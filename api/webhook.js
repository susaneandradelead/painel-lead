// api/webhook.js — Webhook do WhatsApp Business Cloud API (Método LEAD / Suporte LEAD)
// Rota serverless na Vercel, dentro do projeto painel-lead. Projeto ESM.
//
// GET  -> verificação da Meta (hub.mode=subscribe + hub.verify_token)
// POST -> eventos do WhatsApp. Cada mensagem recebida é guardada na caixa
//         privada do Vercel Blob (prefixo inbox/) para o alerta automático
//         da Liz ler em /api/inbox e atender sem deixar cliente esperando.
//         Status de saída (sent/delivered/read) ficam em status/<numero>.json,
//         para a Liz saber se alguém já respondeu pelo aparelho.
// Variáveis de ambiente (produção):
//   WHATSAPP_VERIFY_TOKEN  — token de verificação informado no app da Meta.
//   WHATSAPP_APP_SECRET    — opcional; sem ele a assinatura não é validada.
//   BLOB_READ_WRITE_TOKEN  — criado ao conectar o store whatsapp-inbox-lead.
import crypto from 'node:crypto';
import { put } from '@vercel/blob';

function verifySignature(req, rawBody) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  const signature = req.headers['x-hub-signature-256'];
  if (!secret) return 'no-secret-configured';
  if (!signature) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

function messageText(msg) {
  if (msg.text && msg.text.body) return msg.text.body;
  if (msg.button && msg.button.text) return msg.button.text;
  const reply = msg.interactive && (msg.interactive.button_reply || msg.interactive.list_reply);
  if (reply && (reply.title || reply.id)) return reply.title || reply.id;
  for (const kind of ['image', 'video', 'document', 'audio', 'voice', 'sticker']) {
    if (msg[kind] && msg[kind].caption) return msg[kind].caption;
  }
  if (msg.location) return '[localização]';
  if (msg.contacts) return '[contato compartilhado]';
  return null;
}

async function storeInbox(record) {
  const safeId = String(record.message_id || crypto.randomUUID()).replace(/[^A-Za-z0-9_-]/g, '');
  const pathname = `inbox/${record.received_at_ms}-${safeId}.json`;
  await put(pathname, JSON.stringify(record), {
    access: 'private',
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return pathname;
}

async function storeStatus(st) {
  const recipient = String(st.recipient_id || '').replace(/[^0-9]/g, '');
  if (!recipient) return;
  await put(
    `status/${recipient}.json`,
    JSON.stringify({
      recipient,
      status: st.status,
      message_id: st.id,
      timestamp: st.timestamp,
      updated_at: new Date().toISOString(),
    }),
    {
      access: 'private',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
    }
  );
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Token de verificação inválido');
  }

  if (req.method !== 'POST') {
    return res.status(405).send('Método não permitido');
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks);

  if (verifySignature(req, rawBody) === false) {
    console.log(JSON.stringify({ type: 'webhook_rejected', reason: 'invalid_signature' }));
    return res.status(401).send('Assinatura inválida');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('JSON inválido');
  }

  const jobs = [];
  try {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const contacts = {};
        for (const c of value.contacts || []) {
          if (c.wa_id) contacts[c.wa_id] = c.profile && c.profile.name;
        }
        for (const msg of value.messages || []) {
          const now = new Date();
          const record = {
            type: 'whatsapp_message',
            from: msg.from,
            name: contacts[msg.from] || null,
            message_id: msg.id,
            timestamp: msg.timestamp,
            message_type: msg.type,
            text: messageText(msg),
            media_id:
              (msg.image && msg.image.id) ||
              (msg.audio && msg.audio.id) ||
              (msg.voice && msg.voice.id) ||
              (msg.video && msg.video.id) ||
              (msg.document && msg.document.id) ||
              null,
            context_message_id: (msg.context && msg.context.id) || null,
            received_at: now.toISOString(),
            received_at_ms: now.getTime(),
          };
          console.log(JSON.stringify(record));
          jobs.push(
            storeInbox(record).catch((e) =>
              console.error('Falha ao guardar mensagem na fila', e)
            )
          );
        }
        for (const st of value.statuses || []) {
          console.log(
            JSON.stringify({
              type: 'whatsapp_status',
              message_id: st.id,
              status: st.status,
              recipient: st.recipient_id,
            })
          );
          jobs.push(
            storeStatus(st).catch((e) =>
              console.error('Falha ao guardar status', e)
            )
          );
        }
      }
    }
  } catch (e) {
    console.error('Erro ao processar webhook', e);
  }

  // Guarda antes de responder: a fila é a fonte do alerta automático.
  await Promise.allSettled(jobs);
  return res.status(200).send('EVENT_RECEIVED');
}

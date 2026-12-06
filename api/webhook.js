// api/webhook.js — Webhook do WhatsApp Business Cloud API (Método LEAD / Suporte LEAD)
// Rota serverless na Vercel, dentro do projeto painel-lead.
// O projeto usa ESM ("type": "module"), por isso este arquivo usa export default.
// GET  -> verificação da Meta (hub.mode=subscribe + hub.verify_token)
// POST -> eventos do WhatsApp (mensagens recebidas e status), logados no console da Vercel.
// Variáveis de ambiente na Vercel (projeto painel-lead, produção):
//   WHATSAPP_VERIFY_TOKEN — criado em 2026-12-06, mesmo valor a informar no app da Meta.
//   WHATSAPP_APP_SECRET   — segredo do app Meta (Settings > Basic > App Secret), opcional;
//                           sem ele, a assinatura não é validada e o evento é aceito com aviso no log.
import crypto from 'node:crypto';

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

export default async function handler(req, res) {
  // Verificação da Meta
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

  // Corpo cru, para validar a assinatura X-Hub-Signature-256
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks);

  const signatureOk = verifySignature(req, rawBody);
  if (signatureOk === false) {
    console.log(JSON.stringify({ type: 'webhook_rejected', reason: 'invalid_signature' }));
    return res.status(401).send('Assinatura inválida');
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('JSON inválido');
  }

  // Registra mensagens recebidas e mudanças de status (logs da Vercel)
  try {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        for (const msg of value.messages || []) {
          console.log(
            JSON.stringify({
              type: 'whatsapp_message',
              from: msg.from,
              message_id: msg.id,
              timestamp: msg.timestamp,
              message_type: msg.type,
              text: msg.text && msg.text.body,
              received_at: new Date().toISOString(),
            })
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
        }
      }
    }
  } catch (e) {
    console.error('Erro ao processar webhook', e);
  }

  // A Meta exige resposta 200 rápida; o processamento acontece a partir dos logs.
  return res.status(200).send('EVENT_RECEIVED');
}

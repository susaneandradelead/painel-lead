// api/inbox.js — Fila de mensagens recebidas do WhatsApp, para o alerta
// automático da Liz. Acesso só com a chave WHATSAPP_INBOX_SECRET no header
// x-inbox-secret. As mensagens ficam no store privado do Vercel Blob.
//
// GET  -> { count, messages: [{ pathname, from, name, text, message_type,
//           timestamp, received_at, last_outbound_status }] }
// POST -> { ack: ["inbox/<arquivo>.json", ...] } apaga as mensagens já
//         atendidas, para não acordar a Liz de novo pela mesma mensagem.
import crypto from 'node:crypto';
import { list, get, del } from '@vercel/blob';

function authorized(req) {
  const secret = process.env.WHATSAPP_INBOX_SECRET;
  const given = req.headers['x-inbox-secret'];
  if (!secret || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readJson(pathname) {
  const result = await get(pathname, { access: 'private' });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  return JSON.parse(await new Response(result.stream).text());
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authorized(req)) {
    return res.status(401).json({ error: 'não autorizado' });
  }

  if (req.method === 'GET') {
    const { blobs } = await list({ prefix: 'inbox/', limit: 100 });
    const messages = [];
    for (const blob of blobs) {
      try {
        const record = await readJson(blob.pathname);
        if (record) messages.push({ pathname: blob.pathname, ...record });
      } catch (e) {
        console.error('Falha ao ler mensagem da fila', blob.pathname, e);
      }
    }
    messages.sort((a, b) => (a.received_at_ms || 0) - (b.received_at_ms || 0));

    // Último status de saída por remetente: se alguém já respondeu pelo
    // aparelho depois da mensagem, a Liz não deve responder de novo.
    const senders = [...new Set(messages.map((m) => m.from).filter(Boolean))];
    const statuses = {};
    await Promise.all(
      senders.map(async (from) => {
        try {
          statuses[from] = await readJson(`status/${from}.json`);
        } catch {
          statuses[from] = null;
        }
      })
    );
    for (const m of messages) {
      m.last_outbound_status = statuses[m.from] || null;
    }
    return res.status(200).json({ count: messages.length, messages });
  }

  if (req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      return res.status(400).json({ error: 'JSON inválido' });
    }
    const ack = (Array.isArray(body.ack) ? body.ack : []).filter(
      (p) => typeof p === 'string' && p.startsWith('inbox/') && p.endsWith('.json')
    );
    if (ack.length) await del(ack);
    return res.status(200).json({ acked: ack.length });
  }

  return res.status(405).json({ error: 'método não permitido' });
}

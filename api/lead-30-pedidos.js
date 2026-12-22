// api/lead-30-pedidos.js — Captura de leads da Biblioteca 30 Pedidos.
// POST público: grava lead no Vercel Blob privado (leads-30-pedidos/).
// GET/DELETE com header x-inbox-secret (mesma chave da fila WhatsApp):
// lista leads para sincronizar na planilha "Leads — Biblioteca 30 Pedidos"
// e apaga os já sincronizados (ack).
import crypto from 'node:crypto';
import { put, list, get, del } from '@vercel/blob';

function authorized(req) {
  const secret = process.env.WHATSAPP_INBOX_SECRET;
  const given = req.headers['x-inbox-secret'];
  if (!secret || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') body = JSON.parse(body || '{}');
      const nome = String(body?.nome || '').trim().slice(0, 120);
      const email = String(body?.email || '').trim().slice(0, 160);
      const whatsapp = String(body?.whatsapp || '').trim().slice(0, 40);
      if (!nome || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || whatsapp.replace(/\D/g, '').length < 8) {
        return res.status(400).json({ ok: false, error: 'dados incompletos' });
      }
      const now = new Date();
      const record = {
        nome, email, whatsapp,
        origem: 'Biblioteca 30 pedidos',
        received_at: now.toISOString(),
        received_at_br: now.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      };
      const pathname = `leads-30-pedidos/${now.getTime()}-${crypto.randomUUID()}.json`;
      await put(pathname, JSON.stringify(record), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
      });
      return res.status(200).json({ ok: true, destino: 'blob', pathname });
    }
    if (!authorized(req)) return res.status(401).json({ ok: false });
    if (req.method === 'GET') {
      const { blobs } = await list({ prefix: 'leads-30-pedidos/', limit: 200 });
      const leads = [];
      for (const blob of blobs) {
        try {
          const r = await get(blob.pathname, { access: 'private' });
          if (r?.statusCode === 200 && r.stream) {
            leads.push({ pathname: blob.pathname, ...JSON.parse(await new Response(r.stream).text()) });
          }
        } catch {}
      }
      leads.sort((a, b) => String(a.received_at).localeCompare(String(b.received_at)));
      return res.status(200).json({ ok: true, count: leads.length, leads });
    }
    if (req.method === 'DELETE') {
      let body = req.body;
      if (typeof body === 'string') body = JSON.parse(body || '{}');
      const ack = (Array.isArray(body?.ack) ? body.ack : []).filter(
        (p) => typeof p === 'string' && p.startsWith('leads-30-pedidos/') && p.endsWith('.json'));
      if (ack.length) await del(ack);
      return res.status(200).json({ ok: true, acked: ack.length });
    }
    return res.status(405).json({ ok: false });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 200) });
  }
}

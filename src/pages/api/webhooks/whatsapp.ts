import type { NextApiRequest, NextApiResponse } from 'next';
import crypto from 'crypto';
import { saveOrderStatusEvents } from '@/server/whatsappOrderDelivery';

export const config = { api: { bodyParser: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    const token = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    const challenge = req.query['hub.challenge'];
    if (token && token === token.trim() && req.query['hub.mode'] === 'subscribe' &&
        req.query['hub.verify_token'] === token && typeof challenge === 'string') {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Forbidden');
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }

  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || secret !== secret.trim()) {
    console.error('[whatsapp] Webhook app secret is missing or invalid');
    return res.status(503).send('Webhook unavailable');
  }
  const signature = req.headers['x-hub-signature-256'];
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    return res.status(401).send('Invalid signature');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > 1024 * 1024) return res.status(413).send('Payload too large');
    chunks.push(buffer);
  }
  const rawBody = Buffer.concat(chunks);
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const received = Buffer.from(signature.slice(7), 'hex');
  if (received.length !== digest.length || !crypto.timingSafeEqual(received, digest)) {
    return res.status(401).send('Invalid signature');
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).send('Invalid JSON');
  }
  try {
    await saveOrderStatusEvents(body);
  } catch (error) {
    console.error('[whatsapp] Could not save delivery status', error);
    return res.status(503).send('Could not save delivery status');
  }
  return res.status(200).json({ ok: true });
}

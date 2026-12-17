import type { NextApiRequest, NextApiResponse } from 'next'
import crypto from 'crypto'
import supabaseAdmin from '@/server/supabase'
import { saveOrderStatusEvents } from '@/server/whatsappOrderDelivery'
import { saveAccountUpdateEvents } from '@/server/whatsappAccountEvents'
import { parseWhatsAppRecipient } from '@/utils/whatsappRecipient'

// Simple webhook endpoint for WhatsApp Cloud API status updates.
// - GET: used by Meta to verify the webhook (hub.mode=subscribe & hub.verify_token & hub.challenge)
// - POST: persists incoming messages for the admin chat

export const config = {
  api: {
    bodyParser: false, // necesitamos el raw body para validar firma correctamente
  },
}

async function getRawBody(req: NextApiRequest): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks)
}

function verifySignature(req: NextApiRequest, rawBody: Buffer, appSecret: string): boolean {
  const signature = req.headers['x-hub-signature-256']
  if (typeof signature !== 'string') return false
  const hmac = crypto.createHmac('sha256', appSecret)
  hmac.update(rawBody)
  const expected = 'sha256=' + hmac.digest('hex')
  const expectedBuffer = Buffer.from(expected)
  const signatureBuffer = Buffer.from(signature)
  return expectedBuffer.length === signatureBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, signatureBuffer)
}

function extractTextBody(msg: any): string | null {
  if (!msg) return null
  if (msg.text?.body) return String(msg.text.body)
  if (msg.button?.text) return String(msg.button.text)
  const interactive = msg.interactive
  if (interactive?.button_reply?.title) return String(interactive.button_reply.title)
  if (interactive?.button_reply?.id) return String(interactive.button_reply.id)
  if (interactive?.list_reply?.title) return String(interactive.list_reply.title)
  if (interactive?.list_reply?.description) return String(interactive.list_reply.description)
  return null
}

async function persistIncomingMessages(body: any) {
  const entries = Array.isArray(body?.entry) ? body.entry : []
  const rows = new Map<string, Record<string, any>>()

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : []
    for (const change of changes) {
      const value = change?.value
      const messages = Array.isArray(value?.messages) ? value.messages : []
      const contacts = Array.isArray(value?.contacts) ? value.contacts : []
      const metadata = value?.metadata || {}

      for (const msg of messages) {
        const waId = msg?.id
        if (typeof waId !== 'string' || !waId.trim()) {
          throw new Error('Incoming WhatsApp message has no ID')
        }
        const from = typeof msg?.from === 'string' && msg.from.trim()
          ? msg.from : msg?.from_user_id
        const sender = typeof from === 'string' ? parseWhatsAppRecipient(from) : null
        if (!sender) throw new Error('Incoming WhatsApp message has no valid sender')
        const toNumber = metadata?.phone_number_id || metadata?.display_phone_number || null
        const contact = contacts.find((item: any) =>
          (msg?.from_user_id && item?.user_id === msg.from_user_id) ||
          (msg?.from && item?.wa_id === msg.from)
        ) || (messages.length === 1 && contacts.length === 1 ? contacts[0] : null)
        const profileName = msg?.profile?.name || contact?.profile?.name || contact?.profile?.username || null
        const type = msg?.type || null
        const textBody = extractTextBody(msg)
        const timestampMs = msg?.timestamp ? Number(msg.timestamp) * 1000 : null

        rows.set(waId, {
          wa_id: waId,
          from_number: sender.value,
          to_number: toNumber,
          profile_name: profileName,
          type,
          text_body: textBody,
          direction: 'in',
          payload: msg ?? null,
          timestamp_ms: Number.isFinite(timestampMs) ? timestampMs : null,
        })
      }
    }
  }

  if (!rows.size) return

  const { error } = await supabaseAdmin
    .from('whatsapp_messages')
    .upsert(Array.from(rows.values()), { onConflict: 'wa_id' })
  if (error) throw error
}

export async function handleWhatsAppWebhook(
  req: NextApiRequest,
  res: NextApiResponse,
  verifyToken: string | undefined,
  appSecret: string | undefined,
) {
  if (req.method === 'GET') {
    const mode = req.query['hub.mode']
    const token = req.query['hub.verify_token']
    const challenge = req.query['hub.challenge']
    if (mode === 'subscribe' && token && verifyToken && token === verifyToken) {
      return res.status(200).send(String(challenge))
    }
    return res.status(403).send('Forbidden')
  }

  if (req.method === 'POST') {
    if (!appSecret) {
      console.error('WhatsApp app secret is not configured')
      return res.status(503).send('Webhook unavailable')
    }

    const rawBody = await getRawBody(req)

    let parsed: any
    try {
      parsed = JSON.parse(rawBody.toString('utf8'))
    } catch (err) {
      console.error('Failed to parse webhook body', err)
      return res.status(400).send('Invalid JSON')
    }

    const ok = verifySignature(req, rawBody, appSecret)
    if (!ok) {
      console.error('Webhook signature verification failed')
      return res.status(401).send('Invalid signature')
    }

    try {
      await persistIncomingMessages(parsed)
      await saveOrderStatusEvents(parsed)
      await saveAccountUpdateEvents(parsed)
    } catch (err) {
      console.error('Failed to persist WhatsApp webhook events', err)
      return res.status(503).json({ error: 'Could not save WhatsApp webhook events' })
    }

    return res.status(200).json({ ok: true })
  }

  res.setHeader('Allow', 'GET, POST')
  res.status(405).end('Method Not Allowed')
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  return handleWhatsAppWebhook(req, res, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN, process.env.WHATSAPP_APP_SECRET)
}

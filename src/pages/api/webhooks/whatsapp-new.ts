import type { NextApiRequest, NextApiResponse } from 'next'
import { handleWhatsAppWebhook } from './whatsapp'

export const config = {
  api: {
    bodyParser: false,
  },
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  return handleWhatsAppWebhook(req, res, process.env.WHATSAPP_NEW_WEBHOOK_VERIFY_TOKEN, process.env.WHATSAPP_NEW_APP_SECRET)
}

import type { NextApiRequest, NextApiResponse } from 'next';
import { isSameOriginJson, requireLocalOrderAdmin } from '@/server/localOrderAdmin';
import { localOrderPushConfigured } from '@/server/localOrderPush';
import supabaseAdmin from '@/server/supabase';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', ['POST', 'DELETE']);
    return res.status(405).json({ error: 'Método no permitido.' });
  }
  const userId = await requireLocalOrderAdmin(req, res);
  if (!userId) return;
  if (!isSameOriginJson(req)) return res.status(403).json({ error: 'Solicitud no permitida.' });
  if (req.method === 'POST' && !localOrderPushConfigured()) {
    return res.status(503).json({ error: 'Las notificaciones aún no están configuradas.' });
  }
  const token: unknown = req.body?.token;
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096 || token !== token.trim()) {
    return res.status(400).json({ error: 'Dispositivo inválido.' });
  }
  const result = req.method === 'POST'
    ? await supabaseAdmin.from('local_order_devices').upsert({
      device_token: token, admin_user_id: userId, updated_at: new Date().toISOString(),
    }, { onConflict: 'device_token' })
    : await supabaseAdmin.from('local_order_devices').delete().eq('device_token', token).eq('admin_user_id', userId);
  if (result.error) {
    console.error('[local-orders] Could not update device registration', result.error.code);
    return res.status(503).json({ error: 'No se pudo actualizar el dispositivo.' });
  }
  return res.status(200).json({ ok: true });
}

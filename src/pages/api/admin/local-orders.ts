import type { NextApiRequest, NextApiResponse } from 'next';
import { isSameOriginJson, requireLocalOrderAdmin } from '@/server/localOrderAdmin';
import supabaseAdmin from '@/server/supabase';

const HISTORY_MS = 14 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 200;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Método no permitido.' });
  }
  const userId = await requireLocalOrderAdmin(req, res);
  if (!userId) return;
  const since = new Date(Date.now() - HISTORY_MS).toISOString();

  if (req.method === 'POST') {
    if (!isSameOriginJson(req)) return res.status(403).json({ error: 'Solicitud no permitida.' });
    const orderId = req.body?.orderId;
    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: 'Pedido inválido.' });
    }
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders').select('id').eq('id', orderId).gte('created_at', since).maybeSingle();
    if (orderError) {
      console.error('[local-orders] Could not find order', orderError.code);
      return res.status(503).json({ error: 'No se pudo verificar el pedido.' });
    }
    if (!order) return res.status(404).json({ error: 'Pedido fuera del historial o inexistente.' });
    const { error } = await supabaseAdmin
      .from('local_order_receipts').insert({ order_id: orderId, entered_by: userId });
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'Este pedido ya fue marcado como ingresado.' });
    }
    if (error) {
      console.error('[local-orders] Could not mark order as entered', error.code);
      return res.status(503).json({ error: 'No se pudo marcar el pedido. Inténtalo nuevamente.' });
    }
    return res.status(201).json({ entered: true });
  }

  const rawPage = req.query.page;
  const page = rawPage === undefined ? 0 : Number(rawPage);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000 || Array.isArray(rawPage)) {
    return res.status(400).json({ error: 'Página inválida.' });
  }
  const { data: orders, error } = await supabaseAdmin
    .from('orders')
    .select('id, created_at, items, total, delivery_type, address, local_notification_data, local_order_receipts(entered_at)')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  if (error) {
    console.error('[local-orders] Could not list orders', error.code);
    return res.status(503).json({ error: 'No se pudieron cargar los pedidos.' });
  }
  return res.status(200).json({ orders: (orders || []).slice(0, PAGE_SIZE), hasMore: (orders || []).length > PAGE_SIZE });
}

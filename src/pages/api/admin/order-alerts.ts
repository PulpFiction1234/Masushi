import type { NextApiRequest, NextApiResponse } from 'next';
import { createPagesServerClient } from '@supabase/auth-helpers-nextjs';
import supabaseAdmin from '@/server/supabase';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'PATCH') {
    res.setHeader('Allow', ['GET', 'PATCH']);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabase = createPagesServerClient({ req, res });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return res.status(401).json({ error: 'Unauthorized' });

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('role, is_admin')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) {
    console.error('[admin:order-alerts] Profile lookup failed', profileError);
    return res.status(503).json({ error: 'Unable to verify access' });
  }
  if (!profile || (profile.role !== 'admin' && profile.is_admin !== true)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (process.env.ADMIN_ORDER_ALERTS_ENABLED !== 'true') {
    return res.status(503).json({ error: 'Order alerts are not enabled', code: 'ALERTS_DISABLED' });
  }

  if (req.method === 'PATCH') {
    const id = String(req.body?.id ?? '');
    if (!/^[1-9]\d*$/.test(id)) return res.status(400).json({ error: 'Invalid order ID' });

    const { data, error } = await supabaseAdmin
      .from('orders')
      .update({ admin_seen_at: new Date().toISOString() })
      .eq('id', id)
      .not('admin_order_details', 'is', null)
      .is('admin_seen_at', null)
      .select('id')
      .maybeSingle();
    if (error) {
      console.error('[admin:order-alerts] Acknowledgement failed', error);
      return res.status(500).json({ error: 'Could not acknowledge order' });
    }
    if (!data) return res.status(409).json({ error: 'Order not found or already acknowledged' });
    return res.status(200).json({ ok: true });
  }

  const fields = 'id, items, total, delivery_type, address, created_at, admin_order_details, admin_seen_at';
  const [pending, recent] = await Promise.all([
    supabaseAdmin.from('orders').select(fields)
      .not('admin_order_details', 'is', null).is('admin_seen_at', null)
      .order('created_at', { ascending: true }).limit(100),
    supabaseAdmin.from('orders').select(fields)
      .not('admin_order_details', 'is', null).not('admin_seen_at', 'is', null)
      .order('created_at', { ascending: false }).limit(20),
  ]);
  if (pending.error || recent.error) {
    console.error('[admin:order-alerts] Order lookup failed', pending.error || recent.error);
    return res.status(500).json({ error: 'Could not load orders' });
  }
  return res.status(200).json({ pending: pending.data, recent: recent.data });
}

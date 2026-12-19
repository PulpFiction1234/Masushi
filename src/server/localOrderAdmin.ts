import { createPagesServerClient } from '@supabase/auth-helpers-nextjs';
import type { NextApiRequest, NextApiResponse } from 'next';
import supabaseAdmin from '@/server/supabase';

export async function requireLocalOrderAdmin(req: NextApiRequest, res: NextApiResponse): Promise<string | null> {
  const supabase = createPagesServerClient({ req, res });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    res.status(401).json({ error: 'Debes iniciar sesión.' });
    return null;
  }
  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles').select('role, is_admin').eq('id', user.id).maybeSingle();
  if (profileError) {
    console.error('[local-orders] Could not verify administrator', profileError.code);
    res.status(503).json({ error: 'No se pudo verificar el acceso.' });
    return null;
  }
  if (!profile || (profile.role !== 'admin' && profile.is_admin !== true)) {
    res.status(403).json({ error: 'Acceso restringido a administradores.' });
    return null;
  }
  return user.id;
}

export function isSameOriginJson(req: NextApiRequest): boolean {
  const origin = req.headers.origin;
  const host = req.headers.host;
  const contentType = req.headers['content-type'];
  if (!origin || !host || !contentType?.toLowerCase().startsWith('application/json')) return false;
  try {
    const url = new URL(origin);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    return (url.protocol === 'https:' || localHttp) && url.host === host;
  } catch {
    return false;
  }
}

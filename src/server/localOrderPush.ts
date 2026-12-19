import { JWT } from 'google-auth-library';
import supabaseAdmin from '@/server/supabase';

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

export function localOrderPushConfigured(): boolean {
  return process.env.LOCAL_ORDER_PUSH_ENABLED === 'true'
    && Boolean(process.env.FIREBASE_PROJECT_ID?.trim())
    && Boolean(process.env.FIREBASE_CLIENT_EMAIL?.trim())
    && Boolean(process.env.FIREBASE_PRIVATE_KEY?.trim());
}

export async function notifyLocalOrderDevices(): Promise<void> {
  if (process.env.LOCAL_ORDER_PUSH_ENABLED !== 'true') return;
  if (!localOrderPushConfigured()) throw new Error('Local order push configuration is incomplete');

  const deadlineAt = Date.now() + 8000;
  const deadline = AbortSignal.timeout(8000);
  const devices: { device_token: string; admin_user_id: string }[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabaseAdmin
      .from('local_order_devices').select('device_token, admin_user_id')
      .order('device_token').range(offset, offset + 499).abortSignal(deadline);
    if (error) throw new Error(`Could not load local order devices: ${error.code}`);
    devices.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  if (devices.length === 0) {
    console.warn('[local-orders] No devices are registered for push notifications');
    return;
  }

  const adminIds = [...new Set(devices.map(device => device.admin_user_id))];
  const authorizedIds = new Set<string>();
  for (let offset = 0; offset < adminIds.length; offset += 100) {
    const { data, error } = await supabaseAdmin.from('profiles')
      .select('id, role, is_admin').in('id', adminIds.slice(offset, offset + 100)).abortSignal(deadline);
    if (error) throw new Error(`Could not verify notification recipients: ${error.code}`);
    for (const profile of data || []) {
      if (profile.role === 'admin' || profile.is_admin === true) authorizedIds.add(profile.id);
    }
  }

  const recipients = devices.filter(device => authorizedIds.has(device.admin_user_id));
  if (recipients.length === 0) {
    console.warn('[local-orders] No registered devices belong to an administrator');
    return;
  }

  const auth = new JWT({
    email: process.env.FIREBASE_CLIENT_EMAIL,
    key: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    scopes: [SCOPE],
  });
  if (deadline.aborted) throw new Error('Firebase notification deadline exceeded');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let accessToken: string | null | undefined;
  try {
    const result = await Promise.race([
      auth.getAccessToken(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Firebase authentication timed out')), Math.max(0, deadlineAt - Date.now()));
      }),
    ]);
    accessToken = result.token;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  if (!accessToken) throw new Error('Firebase authentication returned no access token');

  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error('Firebase project ID is missing');
  let failures = 0;
  for (let offset = 0; offset < recipients.length; offset += 20) {
    if (deadline.aborted) throw new Error('Firebase notification deadline exceeded');
    const batch = recipients.slice(offset, offset + 20);
    await Promise.all(batch.map(async ({ device_token }) => {
      try {
        const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: device_token,
              notification: { title: 'Nuevo pedido', body: 'Abre Masushi Local para revisar el pedido.' },
              android: { priority: 'HIGH', notification: { channel_id: 'local_orders' } },
            },
          }),
          signal: deadline,
        });
        if (!response.ok) {
          failures += 1;
          console.error('[local-orders] Firebase rejected a notification', response.status);
        }
      } catch (error) {
        failures += 1;
        console.error('[local-orders] Firebase notification request failed', error instanceof Error ? error.name : 'unknown');
      }
    }));
  }
  if (failures) throw new Error(`Failed to send ${failures} local order notification(s)`);
}

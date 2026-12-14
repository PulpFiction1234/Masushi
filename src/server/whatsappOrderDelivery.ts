import crypto from 'crypto';
import supabaseAdmin from '@/server/supabase';

type DeliveryEvent = {
  event_key: string;
  order_id: string;
  wa_id: string | null;
  status: string;
  provider_timestamp?: number | null;
  http_status?: number | null;
  error_codes?: number[];
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function errorCodes(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const code = record(item)?.code;
    return typeof code === 'number' && Number.isInteger(code) && code >= 0 && code <= 2147483647
      ? [code] : [];
  });
}

export function orderCallbackData(orderId: string | number): string {
  return `local-order:${orderId}`;
}

export async function saveOrderSendResult(
  orderId: string | number,
  result: { status: string; httpStatus?: number; body?: unknown }
): Promise<void> {
  const body = record(result.body);
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const first = record(messages[0]);
  const providerError = record(body?.error);
  const code = providerError?.code;
  const row: DeliveryEvent = {
    event_key: `order:${orderId}`,
    order_id: String(orderId),
    wa_id: typeof first?.id === 'string' ? first.id : null,
    status: result.status === 'accepted' && typeof first?.message_status === 'string'
      ? first.message_status : result.status,
    http_status: result.httpStatus ?? null,
    error_codes: errorCodes([{ code }]),
  };
  const { error } = await supabaseAdmin.from('whatsapp_order_delivery_events')
    .upsert([row], { onConflict: 'event_key', ignoreDuplicates: true });
  if (error) throw error;
}

export async function saveOrderStatusEvents(body: unknown): Promise<void> {
  const rows = new Map<string, DeliveryEvent>();
  const entries = record(body)?.entry;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const changes = record(entry)?.changes;
    for (const change of Array.isArray(changes) ? changes : []) {
      const statuses = record(record(change)?.value)?.statuses;
      for (const value of Array.isArray(statuses) ? statuses : []) {
        const status = record(value);
        const callback = status?.biz_opaque_callback_data;
        if (typeof callback !== 'string' || !/^local-order:\d+$/.test(callback)) continue;
        if (typeof status?.id !== 'string' || !status.id ||
            typeof status.status !== 'string' || !status.status ||
            typeof status.timestamp !== 'string' || !/^\d+$/.test(status.timestamp)) {
          throw new Error('Invalid WhatsApp order status event');
        }
        const timestamp = Number(status.timestamp);
        if (!Number.isSafeInteger(timestamp)) throw new Error('Invalid WhatsApp status timestamp');
        const codes = errorCodes(status.errors);
        const key = crypto.createHash('sha256')
          .update(JSON.stringify([status.id, status.status, status.timestamp, codes]))
          .digest('hex');
        rows.set(key, {
          event_key: `status:${key}`,
          order_id: callback.slice('local-order:'.length),
          wa_id: status.id,
          status: status.status,
          provider_timestamp: timestamp,
          error_codes: codes,
        });
      }
    }
  }
  if (!rows.size) return;
  const { error } = await supabaseAdmin.from('whatsapp_order_delivery_events')
    .upsert(Array.from(rows.values()), { onConflict: 'event_key', ignoreDuplicates: true });
  if (error) throw error;
}

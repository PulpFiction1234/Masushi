import crypto from 'crypto';
import supabaseAdmin from '@/server/supabase';

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export async function saveAccountUpdateEvents(body: unknown): Promise<void> {
  const rows = new Map<string, {
    event_key: string;
    account_id: string;
    event: string;
    provider_timestamp: number;
    violation_type: string | null;
    ban_state: string | null;
    ban_date: string | null;
    restrictions: Array<{ restriction_type: string | null; expiration: number | null }> | null;
  }>();
  const entries = record(body)?.entry;
  for (const rawEntry of Array.isArray(entries) ? entries : []) {
    const entry = record(rawEntry);
    for (const rawChange of Array.isArray(entry?.changes) ? entry.changes : []) {
      const change = record(rawChange);
      if (change?.field !== 'account_update') continue;
      const value = record(change.value);
      if (typeof entry?.id !== 'string' || !entry.id ||
          typeof entry.time !== 'number' || !Number.isSafeInteger(entry.time) ||
          typeof value?.event !== 'string' || !value.event) {
        throw new Error('Invalid WhatsApp account update event');
      }
      if (value.restriction_info != null && !Array.isArray(value.restriction_info)) {
        throw new Error('Invalid WhatsApp account restriction details');
      }
      const restrictions = Array.isArray(value.restriction_info)
        ? value.restriction_info.map((item: unknown) => {
            const restriction = record(item);
            if (!restriction || (restriction.expiration != null &&
                (typeof restriction.expiration !== 'number' || !Number.isSafeInteger(restriction.expiration)))) {
              throw new Error('Invalid WhatsApp account restriction details');
            }
            return {
              restriction_type: optionalText(restriction.restriction_type),
              expiration: typeof restriction.expiration === 'number' ? restriction.expiration : null,
            };
          }) : null;
      const key = crypto.createHash('sha256')
        .update(JSON.stringify([entry.id, entry.time, value]))
        .digest('hex');
      rows.set(key, {
        event_key: key,
        account_id: entry.id,
        event: value.event,
        provider_timestamp: entry.time,
        violation_type: optionalText(record(value.violation_info)?.violation_type),
        ban_state: optionalText(record(value.ban_info)?.waba_ban_state),
        ban_date: optionalText(record(value.ban_info)?.waba_ban_date),
        restrictions,
      });
    }
  }
  if (!rows.size) return;
  const { error } = await supabaseAdmin.from('whatsapp_account_events')
    .upsert(Array.from(rows.values()), { onConflict: 'event_key', ignoreDuplicates: true });
  if (error) throw error;
}

export type LocalOrder = {
  id: number;
  created_at: string;
  items: unknown;
  total: number | string;
  delivery_type: number | string;
  address: string | null;
  local_notification_data: unknown;
  local_order_receipts: unknown;
};

export function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function isLocalOrder(value: unknown): value is LocalOrder {
  const order = record(value);
  return Boolean(order && Number.isSafeInteger(order.id) && typeof order.created_at === 'string'
    && (typeof order.total === 'number' || typeof order.total === 'string')
    && (typeof order.delivery_type === 'number' || typeof order.delivery_type === 'string')
    && (typeof order.address === 'string' || order.address === null));
}

export function enteredAt(order: LocalOrder): string | null {
  const receipt = Array.isArray(order.local_order_receipts)
    ? order.local_order_receipts[0]
    : order.local_order_receipts;
  const value = record(receipt)?.entered_at;
  return typeof value === 'string' && value ? value : null;
}

export function whatsappPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^[1-9]\d{6,14}$/.test(value) ? value : null;
}

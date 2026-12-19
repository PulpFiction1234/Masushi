export type LocalOrderPayload = {
  orderId: number | string;
  customerName: string;
  customerPhone: string;
  address: string;
  detail: string;
  totalLabel: string;
  extras?: string;
  observations?: string;
};

type SendResult =
  | { ok: true; status: number; body: { messages: { id: string; message_status?: string }[] } }
  | { ok: false; status: number; body: { error: { code?: number } } };

function required(name: string): string {
  const value = process.env[name];
  if (!value || value !== value.trim()) throw new Error(`Invalid or missing ${name}`);
  return value;
}

function parameter(value: string | number | undefined, fallback: string): string {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim() || fallback;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

export async function notifyLocalNewOrder(payload: LocalOrderPayload): Promise<SendResult> {
  const phoneId = required('WHATSAPP_PHONE_NUMBER_ID');
  const token = required('WHATSAPP_ACCESS_TOKEN');
  const recipient = required('WHATSAPP_LOCAL_NUMBER');
  const template = required('WHATSAPP_LOCAL_TEMPLATE');
  const language = required('WHATSAPP_LOCAL_LANGUAGE');
  if (!/^\d+$/.test(phoneId)) throw new Error('Invalid WHATSAPP_PHONE_NUMBER_ID');
  if (!/^[1-9]\d{6,14}$/.test(recipient)) throw new Error('Invalid WHATSAPP_LOCAL_NUMBER');
  if (!/^[a-z0-9_]+$/.test(template)) throw new Error('Invalid WHATSAPP_LOCAL_TEMPLATE');
  if (!/^[a-z]{2}(?:_[A-Z]{2})?$/.test(language)) throw new Error('Invalid WHATSAPP_LOCAL_LANGUAGE');
  if (!/^\d+$/.test(String(payload.orderId))) throw new Error('Invalid order ID');

  const parameters = [
    parameter(payload.orderId, 'N/A'),
    parameter(payload.customerName, 'Cliente'),
    parameter(payload.customerPhone, 'Sin teléfono'),
    parameter(payload.address, 'Sin dirección'),
    parameter(payload.detail, 'Sin detalle'),
    parameter(payload.totalLabel, '$0'),
    parameter(payload.extras, 'Sin extras'),
    parameter(payload.observations, 'Sin observaciones'),
  ].map(text => ({ type: 'text', text }));

  const response = await fetch(`https://graph.facebook.com/v27.0/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: `+${recipient}`,
      type: 'template',
      biz_opaque_callback_data: `local-order:${payload.orderId}`,
      template: { name: template, language: { code: language }, components: [{ type: 'body', parameters }] },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const code = record(record(data)?.error)?.code;
    return { ok: false, status: response.status, body: { error: { code: typeof code === 'number' ? code : undefined } } };
  }
  const messages = record(data)?.messages;
  const message = Array.isArray(messages) ? record(messages[0]) : null;
  const id = message?.id;
  if (typeof id !== 'string' || !id) throw new Error('WhatsApp response has no message ID');
  const messageStatus = message?.message_status;
  return {
    ok: true,
    status: response.status,
    body: { messages: [{ id, ...(typeof messageStatus === 'string' ? { message_status: messageStatus } : {}) }] },
  };
}

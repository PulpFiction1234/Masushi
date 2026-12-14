export type OrderConfirmation = {
  orderCount: number | null;
  customerName: string;
  address: string;
  deliveryType: 'delivery' | 'retiro';
};

type EmailSender = (to: string, subject: string, html: string, text: string) => Promise<unknown>;

const WHATSAPP_CONTACT_URL = 'https://wa.me/56940873865';
const ORDER_BANNER_URL = 'https://www.masushi.cl/images/pedidorecibidoemail.png';

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] || character);

export async function sendOrderConfirmation(
  email: string | null | undefined,
  order: OrderConfirmation,
  send: EmailSender,
): Promise<void> {
  const recipient = email?.trim();
  if (!recipient) throw new Error('Authenticated user has no email address');

  const name = order.customerName.trim() || 'cliente';
  const subject = 'Confirmación de tu pedido - Masushi';
  const countText = order.orderCount === null ? '' :
    `Has realizado ${order.orderCount} ${order.orderCount === 1 ? 'pedido' : 'pedidos'} con nosotros.`;
  const text = `¡Hola ${name}! Tu pedido ya fue recibido.${countText ? `\n\n${countText}` : ''}\n\nLugar de entrega: ${order.address}\n\nSi tienes dudas sobre tu pedido, no dudes en contactarnos.\nWhatsApp: ${WHATSAPP_CONTACT_URL}`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#111827">
    <img src="${ORDER_BANNER_URL}" alt="Masushi: pedido recibido" width="600" style="display:block;width:100%;max-width:600px;height:auto">
    <p style="font-size:18px">¡Hola ${escapeHtml(name)}! Tu pedido ya fue recibido.</p>
    ${countText ? `<p>${escapeHtml(countText)}</p>` : ''}
    <p><strong>Lugar de entrega:</strong> ${escapeHtml(order.address)}</p>
    <p>Si tienes dudas sobre tu pedido, no dudes en contactarnos.</p>
    <p><a href="${WHATSAPP_CONTACT_URL}" style="display:inline-block;padding:12px 20px;background:#25D366;color:#000000;text-decoration:none;border-radius:6px;font-weight:bold">Contactar por WhatsApp</a></p>
  </div>`;

  await send(recipient, subject, html, text);
}

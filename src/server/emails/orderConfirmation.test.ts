import test from 'node:test';
import assert from 'node:assert/strict';
import { sendOrderConfirmation, type OrderConfirmation } from './orderConfirmation';

const order: OrderConfirmation = {
  orderCount: 3,
  customerName: 'Ana <Pérez>',
  address: 'Calle & 123',
  deliveryType: 'delivery',
};

test('sends one confirmation to the account email with escaped order details', async () => {
  const calls: Array<{ to: string; subject: string; html: string; text: string }> = [];
  await sendOrderConfirmation(' cliente@example.com ', order, async (to, subject, html, text) => {
    calls.push({ to, subject, html, text });
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, 'cliente@example.com');
  assert.equal(calls[0].subject, 'Confirmación de tu pedido - Masushi');
  assert.match(calls[0].html, /Ana &lt;Pérez&gt;/);
  assert.match(calls[0].html, /Calle &amp; 123/);
  assert.match(calls[0].html, /<img src="https:\/\/www\.masushi\.cl\/images\/pedidorecibidoemail\.png"[^>]*>/);
  assert.ok(calls[0].html.indexOf('<img ') < calls[0].html.indexOf('¡Hola'));
  assert.match(calls[0].text, /Tu pedido ya fue recibido/);
  assert.match(calls[0].text, /Has realizado 3 pedidos con nosotros/);
  assert.match(calls[0].html, /Has realizado 3 pedidos con nosotros/);
  assert.match(calls[0].text, /Lugar de entrega: Calle & 123/);
  assert.match(calls[0].html, /Si tienes dudas sobre tu pedido, no dudes en contactarnos/);
  assert.match(calls[0].html, /<a href="https:\/\/wa\.me\/56940873865"[^>]*>Contactar por WhatsApp<\/a>/);
  assert.match(calls[0].text, /WhatsApp: https:\/\/wa\.me\/56940873865/);
  assert.doesNotMatch(calls[0].html, /tiempo|hora estimada/i);
  assert.doesNotMatch(calls[0].text, /tiempo|hora estimada/i);
});

test('uses pickup labels and a fallback name when appropriate', async () => {
  await sendOrderConfirmation('cliente@example.com', {
    ...order,
    orderCount: 1,
    customerName: ' ',
    deliveryType: 'retiro',
    address: 'Retiro en local Masushi',
  }, async (_to, _subject, html, text) => {
    assert.match(html, /Hola cliente/);
    assert.match(text, /Lugar de entrega: Retiro en local Masushi/);
    assert.match(text, /Has realizado 1 pedido con nosotros/);
    assert.match(text, /https:\/\/wa\.me\/56940873865/);
    assert.doesNotMatch(html + text, /tiempo|hora estimada/i);
  });
});

test('omits the count when it could not be calculated', async () => {
  await sendOrderConfirmation('cliente@example.com', { ...order, orderCount: null },
    async (_to, subject, html, text) => {
      assert.doesNotMatch(subject + html + text, /Has realizado|#123/);
      assert.match(text, /Tu pedido ya fue recibido/);
    });
});

test('reports missing addresses and sender failures without retrying', async () => {
  let calls = 0;
  const send = async () => {
    calls++;
    throw new Error('SMTP failed');
  };
  await assert.rejects(sendOrderConfirmation(null, order, send), /no email address/);
  assert.equal(calls, 0);
  await assert.rejects(sendOrderConfirmation('cliente@example.com', order, send), /SMTP failed/);
  assert.equal(calls, 1);
});

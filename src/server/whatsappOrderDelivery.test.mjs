import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ts from 'typescript';

function setup(env = {}) {
  const writes = [];
  const logs = [];
  let failure = null;
  const admin = {
    from(table) {
      assert.equal(table, 'whatsapp_order_delivery_events');
      return { upsert: async (rows, options) => {
        writes.push({ rows, options });
        return { error: failure };
      } };
    },
  };
  const source = fs.readFileSync(new URL('./whatsappOrderDelivery.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', 'process', 'console', compiled)((name) => {
    if (name === 'crypto') return crypto;
    if (name === '@/server/supabase') return admin;
    throw new Error(`Unexpected dependency: ${name}`);
  }, exports, { env }, { ...console, error: (...args) => logs.push(args) });
  return { ...exports, writes, logs, fail: () => { failure = new Error('DB unavailable'); } };
}

test('records Meta acceptance and message id without phone numbers or message contents', async () => {
  const state = setup();
  await state.saveOrderSendResult(123, { status: 'accepted', httpStatus: 200, body: {
    contacts: [{ input: 'private-phone' }],
    messages: [{ id: 'wamid.example', message_status: 'held_for_quality_assessment' }],
  } });
  assert.deepEqual(state.writes[0].rows[0], {
    event_key: 'order:123', order_id: '123', wa_id: 'wamid.example',
    status: 'held_for_quality_assessment', http_status: 200, error_codes: [],
  });
  assert.deepEqual(state.writes[0].options, { onConflict: 'event_key', ignoreDuplicates: true });
});

test('records only correlated statuses and deduplicates replayed events', async () => {
  const state = setup();
  const status = {
    biz_opaque_callback_data: 'local-order:123', id: 'wamid.example', status: 'failed',
    timestamp: '1700000000', recipient_id: 'private-phone', errors: [{ code: 131026, title: 'private text' }],
  };
  await state.saveOrderStatusEvents({ entry: [{ changes: [{ value: { statuses: [
    status, status, { ...status, biz_opaque_callback_data: undefined },
  ] } }] }] });
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].rows.length, 1);
  const row = state.writes[0].rows[0];
  assert.equal(row.order_id, '123');
  assert.equal(row.wa_id, 'wamid.example');
  assert.equal(row.status, 'failed');
  assert.deepEqual(row.error_codes, [131026]);
  assert.equal(JSON.stringify(row).includes('private'), false);
  await state.saveOrderStatusEvents({ entry: [{ changes: [{ value: { statuses: [status] } }] }] });
  assert.equal(state.writes[1].rows[0].event_key, row.event_key);
});

test('propagates persistence failures and rejects malformed correlated status', async () => {
  const state = setup();
  await assert.rejects(() => state.saveOrderStatusEvents({ entry: [{ changes: [{ value: { statuses: [
    { biz_opaque_callback_data: 'local-order:123', status: 'failed', timestamp: 'bad' },
  ] } }] }] }), /Invalid WhatsApp order status/);
  state.fail();
  await assert.rejects(() => state.saveOrderSendResult(123, { status: 'rejected' }), /DB unavailable/);
});

test('logs redacted Meta failure details only when explicitly enabled', async () => {
  const status = {
    biz_opaque_callback_data: 'local-order:123', id: 'wamid.example', status: 'failed',
    timestamp: '1700000000', recipient_id: 'private recipient',
    errors: [{ code: 131000, title: 'Unable to send', error_data: {
      details: 'Call +56 9 1234 5678 or email user@example.com; token: abc123',
    } }],
  };
  const body = { entry: [{ changes: [{ value: { statuses: [status, status] } }] }] };
  const disabled = setup();
  await disabled.saveOrderStatusEvents(body);
  assert.equal(disabled.logs.length, 0);

  const enabled = setup({ WHATSAPP_ERROR_DETAILS_LOGGING: 'true' });
  await enabled.saveOrderStatusEvents(body);
  assert.equal(enabled.logs.length, 1);
  const text = JSON.stringify(enabled.logs);
  assert.match(text, /131000/);
  assert.match(text, /Unable to send/);
  assert.doesNotMatch(text, /1234 5678|user@example\.com|abc123|private recipient/);
  assert.equal(enabled.writes[0].rows[0].error_codes[0], 131000);
});

test('order template includes a correlation marker without changing its recipient', async () => {
  const state = setup();
  const compile = (url) => ts.transpileModule(fs.readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const recipientExports = {};
  new Function('exports', compile(new URL('../utils/whatsappRecipient.ts', import.meta.url)))(recipientExports);
  const sent = [];
  const senderExports = {};
  new Function('require', 'exports', 'process', 'fetch',
    compile(new URL('../utils/sendWhatsapp.ts', import.meta.url)))((name) => {
    if (name !== './whatsappRecipient') throw new Error(`Unexpected dependency: ${name}`);
    return recipientExports;
  }, senderExports, { env: { WHATSAPP_API_URL: 'https://example.invalid', WHATSAPP_TOKEN: 'test' } },
  async (_url, options) => {
    sent.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => '{}' };
  });
  const notifyExports = {};
  new Function('require', 'exports', 'process',
    compile(new URL('../utils/notifyLocalNewOrder.ts', import.meta.url)))((name) => {
    if (name === '@/utils/sendWhatsapp') return senderExports;
    if (name === '@/server/whatsappOrderDelivery') return state;
    throw new Error(`Unexpected dependency: ${name}`);
  }, notifyExports, { env: { LOCAL_WHATSAPP_NUMBER: '56912345678' } });

  await notifyExports.notifyLocalNewOrder({
    orderId: 123, customerName: 'Cliente', customerPhone: '', address: '',
    detail: 'Pedido', totalLabel: '$1000',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, '56912345678');
  assert.equal(sent[0].recipient_type, 'individual');
  assert.equal(sent[0].biz_opaque_callback_data, 'local-order:123');
  assert.equal(sent[0].template.components[0].parameters.length, 8);
});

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

test('never logs private provider failure details', async () => {
  const status = {
    biz_opaque_callback_data: 'local-order:123', id: 'wamid.example', status: 'failed',
    timestamp: '1700000000', recipient_id: 'private recipient',
    errors: [{ code: 131000, title: 'Unable to send', error_data: {
      details: 'Call +56 9 1234 5678 or email user@example.com; token: abc123',
    } }],
  };
  const body = { entry: [{ changes: [{ value: { statuses: [status, status] } }] }] };
  const enabled = setup({ WHATSAPP_ERROR_DETAILS_LOGGING: 'true' });
  await enabled.saveOrderStatusEvents(body);
  assert.equal(enabled.logs.length, 0);
  assert.equal(enabled.writes[0].rows[0].error_codes[0], 131000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function load(path, stubs) {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  const exports = {};
  const require = name => {
    if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
    return stubs[name];
  };
  new Function('require', 'exports', compiled)(require, exports);
  return exports;
}

function setup({ user = { id: 'admin' }, profile = { role: 'admin', is_admin: false }, receiptError = null, orders = [], pushConfigured = true } = {}) {
  const calls = [];
  const admin = {
    from(table) {
      const query = {
        select(value) { calls.push([table, 'select', value]); return this; },
        eq(...value) { calls.push([table, 'eq', ...value]); return this; },
        gte(...value) { calls.push([table, 'gte', ...value]); return this; },
        order() { return this; },
        range: async () => ({ data: orders, error: null }),
        maybeSingle: async () => ({ data: table === 'profiles' ? profile : { id: 8 }, error: null }),
        insert: async value => { calls.push([table, 'insert', value]); return { error: receiptError }; },
        upsert: async value => { calls.push([table, 'upsert', value]); return { error: null }; },
        delete() { calls.push([table, 'delete']); return this; },
        then(resolve) { resolve({ error: null }); },
      };
      return query;
    },
  };
  const auth = { createPagesServerClient: () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) } }) };
  const helpers = load('../../../server/localOrderAdmin.ts', {
    '@supabase/auth-helpers-nextjs': auth, '@/server/supabase': admin,
  });
  const endpoint = load('./local-orders.ts', { '@/server/localOrderAdmin': helpers, '@/server/supabase': admin }).default;
  const devices = load('./local-order-devices.ts', {
    '@/server/localOrderAdmin': helpers, '@/server/supabase': admin,
    '@/server/localOrderPush': { localOrderPushConfigured: () => pushConfigured },
  }).default;
  const req = {
    method: 'GET', query: {}, body: {},
    headers: { origin: 'https://www.masushi.cl', host: 'www.masushi.cl', 'content-type': 'application/json' },
  };
  const res = {
    statusCode: 0, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return { endpoint, devices, req, res, calls };
}

test('only authenticated administrators can read order history', async () => {
  for (const [options, expected] of [[{ user: null }, 401], [{ profile: { role: 'user', is_admin: false } }, 403]]) {
    const state = setup(options);
    await state.endpoint(state.req, state.res);
    assert.equal(state.res.statusCode, expected);
    assert.equal(state.calls.some(([table]) => table === 'orders'), false);
  }
});

test('device registration requires an administrator, same origin, and configured push', async () => {
  for (const [options, origin, expected] of [
    [{ user: null }, 'https://www.masushi.cl', 401],
    [{ profile: { role: 'user', is_admin: false } }, 'https://www.masushi.cl', 403],
    [{}, 'https://other.example', 403],
    [{ pushConfigured: false }, 'https://www.masushi.cl', 503],
  ]) {
    const state = setup(options);
    state.req.method = 'POST';
    state.req.headers.origin = origin;
    state.req.body = { token: 'valid-device-token-123456' };
    await state.devices(state.req, state.res);
    assert.equal(state.res.statusCode, expected);
    assert.equal(state.calls.some(([table]) => table === 'local_order_devices'), false);
  }
});

test('device registration associates the current admin and deletion is scoped to that admin', async () => {
  const registered = setup();
  registered.req.method = 'POST';
  registered.req.body = { token: 'valid-device-token-123456' };
  await registered.devices(registered.req, registered.res);
  assert.equal(registered.res.statusCode, 200);
  assert.equal(registered.calls.find(([, op]) => op === 'upsert')[2].admin_user_id, 'admin');

  const removed = setup();
  removed.req.method = 'DELETE';
  removed.req.body = { token: 'valid-device-token-123456' };
  await removed.devices(removed.req, removed.res);
  assert.equal(removed.res.statusCode, 200);
  assert.ok(removed.calls.some(([table, op, field, value]) =>
    table === 'local_order_devices' && op === 'eq' && field === 'admin_user_id' && value === 'admin'));
});

test('history is bounded to the last 14 days and is not cached', async () => {
  const state = setup({ orders: [{ id: 8 }] });
  const before = Date.now();
  await state.endpoint(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.headers['Cache-Control'], 'no-store');
  const cutoff = state.calls.find(([table, op]) => table === 'orders' && op === 'gte')[3];
  assert.ok(Math.abs(Date.parse(cutoff) - (before - 14 * 24 * 60 * 60 * 1000)) < 1000);
  assert.deepEqual(state.res.body.orders, [{ id: 8 }]);
});

test('marking an order checks origin and enforces a single shared receipt', async () => {
  const forged = setup();
  forged.req.method = 'POST';
  forged.req.body = { orderId: 8 };
  forged.req.headers.origin = 'https://other.example';
  await forged.endpoint(forged.req, forged.res);
  assert.equal(forged.res.statusCode, 403);
  assert.equal(forged.calls.some(([, op]) => op === 'insert'), false);

  const valid = setup();
  valid.req.method = 'POST';
  valid.req.body = { orderId: 8 };
  await valid.endpoint(valid.req, valid.res);
  assert.equal(valid.res.statusCode, 201);
  assert.deepEqual(valid.calls.find(([table, op]) => table === 'local_order_receipts' && op === 'insert')[2],
    { order_id: 8, entered_by: 'admin' });

  const duplicate = setup({ receiptError: { code: '23505' } });
  duplicate.req.method = 'POST';
  duplicate.req.body = { orderId: 8 };
  await duplicate.endpoint(duplicate.req, duplicate.res);
  assert.equal(duplicate.res.statusCode, 409);
});

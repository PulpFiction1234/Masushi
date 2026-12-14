import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function setup({
  user = { id: 'admin' }, profile = { role: 'admin', is_admin: false }, queryError = null,
  updated = { id: 577 }, alertsEnabled = true,
  pendingRows = [{ id: 577, admin_order_details: { customer_name: 'Ana', customer_phone: '123' } }],
  recentRows = [{ id: 576, admin_order_details: { customer_name: 'Luis', customer_phone: '456' } }],
  customerProfiles = [], customerError = null,
} = {}) {
  const calls = [];
  const admin = {
    from(table) {
      if (table === 'profiles') return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: profile, error: null }; },
        async in(column, ids) { calls.push({ operation: 'profiles', column, ids }); return { data: customerProfiles, error: customerError }; },
      };
      assert.equal(table, 'orders');
      const state = { operation: 'select', filters: [] };
      calls.push(state);
      return {
        select(columns) { state.columns = columns; return this; },
        update(values) { state.operation = 'update'; state.values = values; return this; },
        eq(...args) { state.filters.push(['eq', ...args]); return this; },
        is(...args) { state.filters.push(['is', ...args]); return this; },
        not(...args) { state.filters.push(['not', ...args]); return this; },
        order(column, options) { state.order = { column, ...options }; return this; },
        async limit(limit) {
          state.limit = limit;
          return { data: state.filters.some(([op]) => op === 'is') ? pendingRows : recentRows, error: queryError };
        },
        async maybeSingle() { return { data: updated, error: queryError }; },
      };
    },
  };
  const source = fs.readFileSync(new URL('./order-alerts.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  const exports = {};
  const stubs = {
    '@supabase/auth-helpers-nextjs': { createPagesServerClient: () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) } }) },
    '@/server/supabase': admin,
    '@/utils/name': { buildFullName: (...parts) => parts.filter(Boolean).join(' ') },
  };
  new Function('require', 'exports', 'process', code)((name) => {
    if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
    return stubs[name];
  }, exports, { env: { ADMIN_ORDER_ALERTS_ENABLED: alertsEnabled ? 'true' : 'false' } });
  const res = {
    statusCode: 0,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return { calls, handler: exports.default, res };
}

test('only authenticated administrators can read or acknowledge alerts', async () => {
  for (const [options, expected] of [[{ user: null }, 401], [{ profile: { role: 'user', is_admin: false } }, 403]]) {
    for (const method of ['GET', 'PATCH']) {
      const state = setup(options);
      await state.handler({ method, body: { id: 577 } }, state.res);
      assert.equal(state.res.statusCode, expected);
      assert.equal(state.calls.length, 0);
    }
  }
});

test('reports explicitly when alerts have not been enabled', async () => {
  const state = setup({ alertsEnabled: false });
  await state.handler({ method: 'GET' }, state.res);
  assert.equal(state.res.statusCode, 503);
  assert.equal(state.res.body.code, 'ALERTS_DISABLED');
  assert.equal(state.calls.length, 0);
});

test('lists pending and recently acknowledged orders without caching', async () => {
  const state = setup();
  await state.handler({ method: 'GET' }, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.headers['Cache-Control'], 'no-store');
  assert.deepEqual(state.res.body, {
    pending: [{ id: 577, admin_order_details: { customer_name: 'Ana', customer_phone: '123' } }],
    recent: [{ id: 576, admin_order_details: { customer_name: 'Luis', customer_phone: '456' } }],
    profileWarning: '',
  });
  assert.deepEqual(state.calls[0].filters, [
    ['not', 'admin_order_details', 'is', null], ['is', 'admin_seen_at', null],
  ]);
  assert.equal(state.calls[0].limit, 100);
});

test('fills missing customer details from the matching current profile without replacing snapshots', async () => {
  const pendingRows = [
    { id: 578, user_id: 'customer-1', admin_order_details: { customer_name: '', customer_phone: '' } },
    { id: 579, user_id: 'customer-1', admin_order_details: { customer_name: 'Nombre del pedido', customer_phone: '' } },
  ];
  const state = setup({
    pendingRows,
    recentRows: [],
    customerProfiles: [{ id: 'customer-1', full_name: 'Ana', apellido_paterno: 'Pérez', apellido_materno: null, phone: '12345678' }],
  });
  await state.handler({ method: 'GET' }, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.deepEqual(state.res.body.pending[0].admin_order_details, {
    customer_name: 'Ana Pérez', customer_phone: '12345678',
    customer_name_from_profile: true, customer_phone_from_profile: true,
  });
  assert.deepEqual(state.res.body.pending[1].admin_order_details, {
    customer_name: 'Nombre del pedido', customer_phone: '12345678', customer_phone_from_profile: true,
  });
  assert.equal('user_id' in state.res.body.pending[0], false);
  assert.equal(pendingRows[0].admin_order_details.customer_name, '');
  assert.deepEqual(state.calls[2], { operation: 'profiles', column: 'id', ids: ['customer-1'] });
});

test('keeps orders visible and reports profile lookup failures', async () => {
  const state = setup({
    pendingRows: [{ id: 578, user_id: 'customer-1', admin_order_details: { customer_name: '', customer_phone: '' } }],
    recentRows: [],
    customerError: new Error('Profile unavailable'),
  });
  await state.handler({ method: 'GET' }, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.body.pending[0].id, 578);
  assert.match(state.res.body.profileWarning, /No se pudieron consultar/);
});

test('acknowledges only an unseen order with alert details', async () => {
  const state = setup();
  await state.handler({ method: 'PATCH', body: { id: '577' } }, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.calls[0].operation, 'update');
  assert.ok(Number.isFinite(Date.parse(state.calls[0].values.admin_seen_at)));
  assert.deepEqual(state.calls[0].filters, [
    ['eq', 'id', '577'], ['not', 'admin_order_details', 'is', null], ['is', 'admin_seen_at', null],
  ]);
  const alreadySeen = setup({ updated: null });
  await alreadySeen.handler({ method: 'PATCH', body: { id: 577 } }, alreadySeen.res);
  assert.equal(alreadySeen.res.statusCode, 409);
});

test('rejects invalid IDs and reports database failures', async () => {
  const invalid = setup();
  await invalid.handler({ method: 'PATCH', body: { id: '1 OR true' } }, invalid.res);
  assert.equal(invalid.res.statusCode, 400);
  assert.equal(invalid.calls.length, 0);
  const failure = setup({ queryError: new Error('Database unavailable') });
  await failure.handler({ method: 'GET' }, failure.res);
  assert.equal(failure.res.statusCode, 500);
});

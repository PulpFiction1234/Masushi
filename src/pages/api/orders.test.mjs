import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const nameHelpers = {};
const nameCode = ts.transpileModule(fs.readFileSync(new URL('../../utils/name.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
}).outputText;
new Function('exports', nameCode)(nameHelpers);

function setup({ duplicate = false, emailFails = false, localFails = false, localRejected = false, authFails = false, countFails = false, profileCountFails = false, diagnosticsFail = false, alertsEnabled = true, customerProfile = { full_name: 'Ana', phone: '56912345678' }, customerProfileError = null } = {}) {
  const calls = { email: [], whatsapp: [], local: [], errors: [], count: [], diagnostics: [], inserts: [] };
  const order = { id: 123, user_id: 'user-id', total: 12000 };
  const query = {
    select() { return this; },
    eq() { return this; },
    gte() { return this; },
    lt() { return this; },
    insert(value) { calls.inserts.push(value); return this; },
    maybeSingle: async () => ({ data: duplicate ? order : null, error: null }),
    single: async () => ({ data: order, error: null }),
    then(resolve, reject) { return Promise.resolve({ data: [], count: 1, error: null }).then(resolve, reject); },
  };
  const supabase = {
    auth: { getUser: async () => authFails
      ? { data: { user: null }, error: new Error('Invalid session') }
      : { data: { user: { id: 'user-id', email: 'cliente@example.com' } }, error: null } },
    from: () => query,
  };
  const admin = {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      single: async () => ({ data: customerProfile, error: customerProfileError }),
      maybeSingle: async () => profileCountFails
        ? { data: null, error: new Error('Profile lookup failed') }
        : { data: { legacy_order_count: 2 }, error: null },
    }),
  };
  const stubs = {
    '@supabase/auth-helpers-nextjs': { createPagesServerClient: () => supabase },
    '@supabase/supabase-js': { createClient: () => supabase },
    '@/server/supabase': admin,
    '@/server/whatsappOrderDelivery': {
      saveOrderSendResult: async (...args) => {
        calls.diagnostics.push(args);
        if (diagnosticsFail) throw new Error('Database unavailable');
      },
    },
    '@/server/customerOrderCount': {
      getCustomerOrderCount: async (userId, legacyCount) => {
        calls.count.push({ userId, legacyCount });
        if (countFails) throw new Error('Count failed');
        return legacyCount + 3;
      },
    },
    '@/utils/sendWhatsapp': {
      sendWhatsAppMessage: async (...args) => { calls.whatsapp.push(args); return { ok: true }; },
      sendWhatsAppTemplate: async (...args) => { calls.whatsapp.push(args); return { ok: true }; },
    },
    '@/utils/notifyLocalNewOrder': {
      notifyLocalNewOrder: async (payload) => {
        calls.local.push(payload);
        if (localFails) throw new Error('WhatsApp failed');
        return { target: 'local', result: { ok: !localRejected, status: localRejected ? 400 : 200 } };
      },
    },
    '@/utils/sendEmail': async () => {},
    '@/server/emails/orderConfirmation': {
      sendOrderConfirmation: async (email, payload) => {
        calls.email.push({ email, payload });
        if (emailFails) throw new Error('SMTP failed');
      },
    },
    '@/utils/name': nameHelpers,
    '@/utils/phone': { normalizePhone: (phone) => phone },
    '@/utils/estimateTimes': {
      getEstimateRange: () => null,
      getEstimateWindow: () => null,
      formatEstimate: () => null,
      formatWindow: () => '19:00 - 19:40',
    },
    '@/utils/checkout': { COSTO_DELIVERY: 0, fmt: (n) => `$${n}`, paymentLabel: (value) => value },
    '@/server/birthdayEligibility': { BIRTHDAY_COUPON_CODE: 'BIRTHDAY' },
    '@/utils/promos': { MASUSHI_DAY_CODE: 'MASUSHI', MASUSHI_DAY_PERCENT: 10, isMasushiDayActive: () => false },
    '@/data/productos': { productos: [] },
  };
  const source = fs.readFileSync(new URL('./orders.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  const mockedRequire = (name) => {
    if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
    return stubs[name];
  };
  const mockProcess = { env: { WHATSAPP_API_URL: 'mock', WHATSAPP_TOKEN: 'mock', INTERNAL_WHATSAPP_NUMBER: '56900000000', ADMIN_ORDER_ALERTS_ENABLED: alertsEnabled ? 'true' : 'false' } };
  new Function('require', 'exports', 'process', 'console', compiled)(mockedRequire, exports, mockProcess, {
    ...console,
    error: (...args) => { calls.errors.push(args); },
    log: () => {},
  });
  const req = {
    method: 'POST',
    headers: {},
    body: {
      idempotency_key: '12345678-1234-1234-1234-123456789abc',
      items: [],
      total: 12000,
      delivery_type: 'retiro',
    },
  };
  const res = {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return { calls, handler: exports.default, req, res };
}

test('new order sends customer email and local WhatsApp, not customer WhatsApp', async () => {
  const state = setup();
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.body.email.status, 'sent');
  assert.equal(state.calls.email.length, 1);
  assert.equal(state.calls.email[0].email, 'cliente@example.com');
  assert.equal(state.calls.email[0].payload.orderCount, 5);
  assert.equal('orderId' in state.calls.email[0].payload, false);
  assert.deepEqual(state.calls.count, [{ userId: 'user-id', legacyCount: 2 }]);
  assert.equal('estimatedTime' in state.calls.email[0].payload, false);
  assert.equal(state.calls.local.length, 1);
  assert.equal(state.calls.local[0].orderId, 123);
  assert.equal(state.calls.local[0].customerPhone, '56912345678');
  assert.equal(state.calls.whatsapp.length, 0);
  assert.equal(state.calls.diagnostics[0][1].status, 'accepted');
});

test('a count failure sends the confirmation without an incorrect number', async () => {
  for (const options of [{ countFails: true }, { profileCountFails: true }]) {
    const state = setup(options);
    await state.handler(state.req, state.res);
    assert.equal(state.res.statusCode, 200);
    assert.equal(state.res.body.email.status, 'sent');
    assert.equal(state.calls.email.length, 1);
    assert.equal(state.calls.email[0].payload.orderCount, null);
    assert.equal(state.calls.local.length, 1);
    assert.ok(state.calls.errors.some(([message]) => message.includes('Failed to count customer orders')));
  }
});

test('unverified sessions cannot create orders or send notifications', async () => {
  const state = setup({ authFails: true });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 401);
  assert.equal(state.calls.local.length, 0);
  assert.equal(state.calls.email.length, 0);
  assert.equal(state.calls.whatsapp.length, 0);
  assert.equal(state.calls.diagnostics.length, 0);
});

test('diagnostic storage failure does not resend or prevent order confirmation', async () => {
  const state = setup({ diagnosticsFail: true });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.calls.local.length, 1);
  assert.equal(state.calls.email.length, 1);
  assert.ok(state.res.body.whatsapp.some((entry) => entry.warning === 'Could not save WhatsApp delivery diagnostics'));
  assert.ok(state.calls.errors.some(([message]) => message.includes('Failed to save local WhatsApp delivery diagnostics')));
});

test('email failure leaves the order and local notification intact', async () => {
  const state = setup({ emailFails: true });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.body.email.status, 'failed');
  assert.equal(state.calls.local.length, 1);
  assert.equal(state.calls.email.length, 1);
  assert.equal(state.calls.whatsapp.length, 0);
  assert.ok(state.calls.errors.some(([message]) => message.includes('Failed to send customer confirmation')));
});

test('local WhatsApp failure does not prevent the customer email', async () => {
  const state = setup({ localFails: true });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.body.email.status, 'sent');
  assert.equal(state.calls.local.length, 1);
  assert.equal(state.calls.email.length, 1);
  assert.ok(state.calls.errors.some(([message]) => message.includes('Error sending WhatsApp')));
});

test('a provider rejection is logged and does not prevent the customer email', async () => {
  const state = setup({ localRejected: true });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.body.email.status, 'sent');
  assert.equal(state.calls.local.length, 1);
  assert.equal(state.calls.email.length, 1);
  assert.equal(state.calls.whatsapp.length, 0);
  assert.ok(state.calls.errors.some(([message]) => message.includes('Local WhatsApp notification failed')));
});

test('duplicate order does not resend either notification', async () => {
  const state = setup({ duplicate: true });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.res.body.duplicate, true);
  assert.equal(state.calls.local.length, 0);
  assert.equal(state.calls.email.length, 0);
  assert.equal(state.calls.whatsapp.length, 0);
  assert.equal(state.calls.inserts.length, 0);
});

test('new order stores its admin alert details in the same insert', async () => {
  const state = setup();
  Object.assign(state.req.body, {
    customer: { name: 'Ana Pérez', phone: '56912345678' },
    payment_method: 'efectivo',
    pagar_con: 20000,
    extras: 'Palitos: 2',
    extrasDetalle: { palitosGratis: 2 },
    observaciones: 'Sin cebolla',
  });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.deepEqual(state.calls.inserts[0].admin_order_details, {
    customer_name: 'Ana',
    customer_phone: '56912345678',
    payment_method: 'efectivo',
    pagar_con: 20000,
    extras: 'Palitos: 2',
    extras_detalle: { palitosGratis: 2 },
    observations: 'Sin cebolla',
    discount_label: null,
    discount_amount: 0,
    gift_card_amount: 0,
  });
});

test('orders remain compatible with the old schema when alerts are disabled', async () => {
  const state = setup({ alertsEnabled: false });
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal('admin_order_details' in state.calls.inserts[0], false);
});

test('stores the profile when checkout sends empty customer fields', async () => {
  const state = setup({ customerProfile: { full_name: 'Ana', apellido_paterno: 'Pérez', phone: '56912345678' } });
  state.req.body.customer = { name: ' ', phone: '' };
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.calls.inserts[0].admin_order_details.customer_name, 'Ana Pérez');
  assert.equal(state.calls.inserts[0].admin_order_details.customer_phone, '56912345678');
});

test('uses supplied customer details when the profile cannot be loaded', async () => {
  const state = setup({ customerProfile: null, customerProfileError: new Error('Profile unavailable') });
  state.req.body.customer = { name: ' Cliente ', phone: ' 12345678 ' };
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.calls.inserts[0].admin_order_details.customer_name, 'Cliente');
  assert.equal(state.calls.inserts[0].admin_order_details.customer_phone, '12345678');
  assert.ok(state.calls.errors.some(([message]) => message.includes('Failed to load customer profile')));
});

test('customer order count includes only that user and their preserved history', async () => {
  const source = fs.readFileSync(new URL('../../server/customerOrderCount.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  let result = { count: 3, error: null };
  const calls = [];
  const admin = {
    from(table) {
      calls.push({ table });
      return {
        select(columns, options) { calls.push({ columns, options }); return this; },
        eq(column, value) { calls.push({ column, value }); return Promise.resolve(result); },
      };
    },
  };
  const exports = {};
  new Function('require', 'exports', compiled)((name) => {
    if (name !== './supabase') throw new Error(`Unexpected dependency: ${name}`);
    return { __esModule: true, default: admin };
  }, exports);

  assert.equal(await exports.getCustomerOrderCount('customer-1', 2), 5);
  assert.deepEqual(calls, [
    { table: 'orders' },
    { columns: 'id', options: { count: 'exact', head: true } },
    { column: 'user_id', value: 'customer-1' },
  ]);
  result = { count: null, error: new Error('Count failed') };
  await assert.rejects(exports.getCustomerOrderCount('customer-1', 2), /Count failed/);
  result = { count: null, error: null };
  await assert.rejects(exports.getCustomerOrderCount('customer-1', 2), /Invalid customer order count/);
});

test('paid WhatsApp test endpoints are unavailable outside development', async () => {
  for (const name of ['line-width', 'send-whatsapp', 'trigger-order-notification']) {
    const source = fs.readFileSync(new URL(`./test/${name}.ts`, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    let sends = 0;
    const mockedRequire = () => ({
      sendWhatsAppMessage: async () => { sends++; },
      sendWhatsAppTemplate: async () => { sends++; },
    });
    const exports = {};
    new Function('require', 'exports', 'process', compiled)(mockedRequire, exports, { env: { NODE_ENV: 'production' } });
    const res = {
      statusCode: 0,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await exports.default({ method: 'POST', body: { phone: '56900000000', text: 'test' } }, res);
    assert.equal(res.statusCode, 404, name);
    assert.equal(sends, 0, name);
  }
});

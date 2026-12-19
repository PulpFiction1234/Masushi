import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function setup({ enabled = true, status = 200 } = {}) {
  const calls = [];
  const logs = [];
  const env = enabled ? {
    LOCAL_ORDER_PUSH_ENABLED: 'true', FIREBASE_PROJECT_ID: 'test-project',
    FIREBASE_CLIENT_EMAIL: 'service@example.invalid', FIREBASE_PRIVATE_KEY: 'test-key',
  } : {};
  const admin = {
    from(table) {
      return table === 'local_order_devices'
        ? { select() { return this; }, order() { return this; }, range() { return this; }, abortSignal: async () => ({
          data: [
            { device_token: 'authorized-device-token', admin_user_id: 'admin' },
            { device_token: 'former-admin-device-token', admin_user_id: 'former' },
          ], error: null,
        }) }
        : { select() { return this; }, in() { return this; }, abortSignal: async () => ({
          data: [{ id: 'admin', role: 'admin', is_admin: false }, { id: 'former', role: 'user', is_admin: false }],
          error: null,
        }) };
    },
  };
  class JWT {
    async getAccessToken() { return { token: 'access-token' }; }
  }
  const fetch = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return { ok: status < 400, status };
  };
  const source = fs.readFileSync(new URL('./localOrderPush.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, esModuleInterop: true },
  }).outputText;
  const stubs = { 'google-auth-library': { JWT }, '@/server/supabase': admin };
  const exports = {};
  new Function('require', 'exports', 'process', 'fetch', 'console', compiled)(
    name => {
      if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
      return stubs[name];
    },
    exports, { env }, fetch, { ...console, error: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
  );
  return { ...exports, calls, logs };
}

test('push is disabled until explicitly configured', async () => {
  const state = setup({ enabled: false });
  assert.equal(state.localOrderPushConfigured(), false);
  await state.notifyLocalOrderDevices();
  assert.equal(state.calls.length, 0);
});

test('only current administrators receive a generic notification', async () => {
  const state = setup();
  assert.equal(state.localOrderPushConfigured(), true);
  await state.notifyLocalOrderDevices();
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].body.message.token, 'authorized-device-token');
  assert.equal(state.calls[0].body.message.notification.title, 'Nuevo pedido');
  assert.equal(state.calls[0].body.message.android.notification.channel_id, 'local_orders');
  assert.equal('data' in state.calls[0].body.message, false);
});

test('provider failures are surfaced without logging device tokens', async () => {
  const state = setup({ status: 500 });
  await assert.rejects(() => state.notifyLocalOrderDevices(), /Failed to send/);
  assert.equal(state.calls.length, 1);
  assert.equal(JSON.stringify(state.logs).includes('authorized-device-token'), false);
});

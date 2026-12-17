import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ts from 'typescript';

function setup(upsert, env = { WHATSAPP_APP_SECRET: 'test-secret' }, saveStatuses = async () => {}, saveAccounts = async () => {}) {
  const calls = [];
  const errors = [];
  const admin = {
    from(table) {
      assert.equal(table, 'whatsapp_messages');
      return {
        upsert(rows, options) {
          calls.push({ rows, options });
          return upsert(rows, options);
        },
      };
    },
  };
  const source = fs.readFileSync(new URL('./whatsapp.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  const recipientSource = fs.readFileSync(new URL('../../../utils/whatsappRecipient.ts', import.meta.url), 'utf8');
  const recipientCompiled = ts.transpileModule(recipientSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const recipients = {};
  new Function('exports', recipientCompiled)(recipients);
  const mocks = {
    crypto,
    '@/server/supabase': admin,
    '@/utils/whatsappRecipient': recipients,
    '@/server/whatsappOrderDelivery': { saveOrderStatusEvents: saveStatuses },
    '@/server/whatsappAccountEvents': { saveAccountUpdateEvents: saveAccounts },
  };
  new Function('require', 'exports', 'process', 'console', compiled)((name) => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
    return mocks[name];
  }, exports, { env }, { ...console, error: (...args) => errors.push(args) });

  const request = (body, headers = {}) => ({
    method: 'POST',
    headers: {
      ...(env.WHATSAPP_APP_SECRET ? {
        'x-hub-signature-256': 'sha256=' +
          crypto.createHmac('sha256', env.WHATSAPP_APP_SECRET).update(body).digest('hex'),
      } : {}),
      ...headers,
    },
    async *[Symbol.asyncIterator]() { yield Buffer.from(body); },
  });
  const response = () => ({
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  });
  return { handler: exports.default, handleWhatsAppWebhook: exports.handleWhatsAppWebhook, calls, errors, request, response };
}

const message = {
  id: 'wamid.example',
  from: '56900000000',
  timestamp: '1700000000',
  type: 'text',
  text: { body: 'Hola' },
};
const event = (messages) => JSON.stringify({
  entry: [{ changes: [{ value: {
    metadata: { phone_number_id: 'local-id' },
    contacts: [{ profile: { name: 'Cliente' } }],
    messages,
  } }] }],
});

test('preserves Meta webhook verification without requiring the app secret', async () => {
  const state = setup(async () => ({ error: null }), { WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify-token' });
  const res = state.response();
  await state.handler({
    method: 'GET',
    query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-token', 'hub.challenge': 'challenge' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'challenge');
});

test('waits for the incoming messages to be saved before responding', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const state = setup(() => pending);
  const res = state.response();
  const response = state.handler(state.request(event([message, message])), res);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(res.statusCode, 0);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].rows.length, 1);
  assert.equal(state.calls[0].rows[0].wa_id, message.id);
  assert.equal(state.calls[0].rows[0].text_body, 'Hola');
  assert.equal(state.calls[0].rows[0].from_number, message.from);
  assert.deepEqual(state.calls[0].options, { onConflict: 'wa_id' });
  finish({ error: null });
  await response;
  assert.equal(res.statusCode, 200);
});

test('returns an error when saving fails and accepts idempotent retries', async () => {
  const saved = new Map();
  let attempts = 0;
  const state = setup(async (rows) => {
    attempts++;
    if (attempts === 1) return { error: new Error('Database unavailable') };
    for (const row of rows) saved.set(row.wa_id, row);
    return { error: null };
  });
  for (const expected of [503, 200, 200]) {
    const res = state.response();
    await state.handler(state.request(event([message])), res);
    assert.equal(res.statusCode, expected);
  }
  assert.equal(saved.size, 1);
  assert.equal(state.errors.length, 1);
});

test('unrelated status-only events succeed and missing message IDs fail', async () => {
  const state = setup(async () => ({ error: null }));
  const statusRes = state.response();
  await state.handler(state.request(event([])), statusRes);
  assert.equal(statusRes.statusCode, 200);
  assert.equal(state.calls.length, 0);

  const invalidRes = state.response();
  await state.handler(state.request(event([{ ...message, id: null }])), invalidRes);
  assert.equal(invalidRes.statusCode, 503);
  assert.equal(state.calls.length, 0);
});

test('returns 503 when delivery status persistence fails', async () => {
  const state = setup(async () => ({ error: null }), { WHATSAPP_APP_SECRET: 'test-secret' },
    async () => { throw new Error('Database unavailable'); });
  const res = state.response();
  await state.handler(state.request(event([])), res);
  assert.equal(res.statusCode, 503);
  assert.equal(state.errors.length, 1);
});

test('returns 503 when account event persistence fails', async () => {
  const state = setup(async () => ({ error: null }), { WHATSAPP_APP_SECRET: 'test-secret' },
    async () => {}, async () => { throw new Error('Database unavailable'); });
  const res = state.response();
  await state.handler(state.request(event([])), res);
  assert.equal(res.statusCode, 503);
  assert.equal(state.errors.length, 1);
});

test('waits for signed account updates to be saved before responding', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  let received;
  const state = setup(async () => ({ error: null }), { WHATSAPP_APP_SECRET: 'test-secret' },
    async () => {}, async (body) => { received = body; await pending; });
  const body = JSON.stringify({ entry: [{ id: 'account', time: 1700000000, changes: [
    { field: 'account_update', value: { event: 'ACCOUNT_RESTRICTION' } },
  ] }] });
  const res = state.response();
  const response = state.handler(state.request(body), res);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(res.statusCode, 0);
  assert.equal(received.entry[0].changes[0].value.event, 'ACCOUNT_RESTRICTION');
  finish();
  await response;
  assert.equal(res.statusCode, 200);
});

test('preserves phone conversations and stores identifier-only senders separately', async () => {
  const state = setup(async () => ({ error: null }));
  const res = state.response();
  await state.handler(state.request(event([
    { ...message, id: 'phone', from_user_id: 'CL.abc123' },
    { ...message, id: 'bsuid', from: undefined, from_user_id: 'CL.abc123' },
  ])), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(state.calls[0].rows.map((row) => row.from_number), [message.from, 'CL.abc123']);
});

test('associates names with the matching sender in a batch', async () => {
  const state = setup(async () => ({ error: null }));
  const body = JSON.stringify({ entry: [{ changes: [{ value: {
    contacts: [
      { user_id: 'CL.first', profile: { name: 'Primero' } },
      { user_id: 'CL.second', profile: { username: 'segundo' } },
    ],
    messages: [
      { ...message, id: 'one', from: undefined, from_user_id: 'CL.second' },
      { ...message, id: 'two', from: undefined, from_user_id: 'CL.first' },
    ],
  } }] }] });
  const res = state.response();
  await state.handler(state.request(body), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(state.calls[0].rows.map((row) => row.profile_name), ['segundo', 'Primero']);
});

test('rejects messages without a usable phone or identifier for retry', async () => {
  const state = setup(async () => ({ error: null }));
  const res = state.response();
  await state.handler(state.request(event([{ ...message, from: undefined, from_user_id: 'invalid' }])), res);
  assert.equal(res.statusCode, 503);
  assert.equal(state.calls.length, 0);
});

test('rejects malformed or invalid signatures without throwing', async () => {
  const secret = 'test-secret';
  const state = setup(async () => ({ error: null }), { WHATSAPP_APP_SECRET: secret });
  const body = event([message]);
  for (const signature of [undefined, ['invalid'], 'sha256=short', 'sha256=' + '0'.repeat(64)]) {
    const res = state.response();
    await state.handler(state.request(body, { 'x-hub-signature-256': signature }), res);
    assert.equal(res.statusCode, 401);
  }
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
  const res = state.response();
  await state.handler(state.request(body, { 'x-hub-signature-256': signature }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(state.calls.length, 1);
});

test('fails closed when the app secret is missing', async () => {
  const state = setup(async () => ({ error: null }), {});
  const res = state.response();
  await state.handler(state.request(event([message])), res);
  assert.equal(res.statusCode, 503);
  assert.equal(state.calls.length, 0);
  assert.equal(state.errors.length, 1);
});

test('new webhook uses only its own verification token and app secret', async () => {
  const state = setup(async () => ({ error: null }), {
    WHATSAPP_APP_SECRET: 'old-secret', WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'old-token',
  });
  const source = fs.readFileSync(new URL('./whatsapp-new.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  new Function('require', 'exports', 'process', code)((name) => {
    if (name !== './whatsapp') throw new Error(`Unexpected dependency: ${name}`);
    return { handleWhatsAppWebhook: state.handleWhatsAppWebhook };
  }, exports, { env: { WHATSAPP_NEW_APP_SECRET: 'new-secret', WHATSAPP_NEW_WEBHOOK_VERIFY_TOKEN: 'new-token' } });
  assert.equal(exports.config.api.bodyParser, false);

  for (const [token, expected] of [['old-token', 403], ['new-token', 200]]) {
    const res = state.response();
    await exports.default({ method: 'GET', query: {
      'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': 'challenge',
    } }, res);
    assert.equal(res.statusCode, expected);
  }
  const body = event([]);
  for (const [secret, expected] of [['old-secret', 401], ['new-secret', 200]]) {
    const res = state.response();
    const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    await exports.default(state.request(body, { 'x-hub-signature-256': signature }), res);
    assert.equal(res.statusCode, expected);
  }
});

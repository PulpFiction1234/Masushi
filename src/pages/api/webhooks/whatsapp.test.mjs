import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ts from 'typescript';

function setup(save = async () => {}, env = { WHATSAPP_APP_SECRET: 'secret', WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'verify' }) {
  const source = fs.readFileSync(new URL('./whatsapp.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  const exports = {};
  new Function('require', 'exports', 'process', 'console', compiled)(name => {
    if (name === 'crypto') return crypto;
    if (name === '@/server/whatsappOrderDelivery') return { saveOrderStatusEvents: save };
    throw new Error(`Unexpected dependency: ${name}`);
  }, exports, { env }, { ...console, error() {} });
  const request = (body, signature) => ({
    method: 'POST',
    headers: { 'x-hub-signature-256': signature ?? 'sha256=' + crypto.createHmac('sha256', 'secret').update(body).digest('hex') },
    async *[Symbol.asyncIterator]() { yield Buffer.from(body); },
  });
  const response = () => ({
    statusCode: 0, body: null,
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
    setHeader() {},
  });
  return { handler: exports.default, request, response };
}

test('verifies the Meta challenge only with the configured token', async () => {
  const state = setup();
  for (const [token, expected] of [['verify', 200], ['wrong', 403]]) {
    const res = state.response();
    await state.handler({ method: 'GET', query: { 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': 'challenge' } }, res);
    assert.equal(res.statusCode, expected);
    if (expected === 200) assert.equal(res.body, 'challenge');
  }
});

test('requires a valid signature and waits for persistence before acknowledging', async () => {
  let resolve;
  let calls = 0;
  const state = setup(() => { calls++; return new Promise(r => { resolve = r; }); });
  const invalid = state.response();
  await state.handler(state.request('{}', 'sha256=' + '0'.repeat(64)), invalid);
  assert.equal(invalid.statusCode, 401);
  assert.equal(calls, 0);
  const valid = state.response();
  const pending = state.handler(state.request('{}'), valid);
  await new Promise(r => setImmediate(r));
  assert.equal(valid.statusCode, 0);
  resolve();
  await pending;
  assert.equal(valid.statusCode, 200);
});

test('rejects malformed or oversized bodies and returns 503 on persistence failures', async () => {
  const state = setup(async () => { throw new Error('DB unavailable'); });
  for (const [body, expected] of [['not json', 400], ['x'.repeat(1024 * 1024 + 1), 413], ['{}', 503]]) {
    const res = state.response();
    await state.handler(state.request(body), res);
    assert.equal(res.statusCode, expected);
  }
});

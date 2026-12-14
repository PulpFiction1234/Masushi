import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function compile(url) {
  return ts.transpileModule(fs.readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
}

const recipients = {};
new Function('exports', compile(new URL('../../../utils/whatsappRecipient.ts', import.meta.url)))(recipients);

function setup() {
  const calls = { sends: [], inserts: [], requests: [] };
  const admin = {
    from(table) {
      if (table === 'profiles') return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({ data: { role: 'admin' }, error: null }),
      };
      assert.equal(table, 'whatsapp_messages');
      return { insert: async (row) => { calls.inserts.push(row); return { error: null }; } };
    },
  };
  const stubs = {
    '@supabase/auth-helpers-nextjs': {
      createPagesServerClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'admin' } } } }) } }),
    },
    '@/server/supabase': admin,
    '@/utils/whatsappRecipient': recipients,
    '@/utils/sendWhatsapp': {
      sendWhatsAppMessage: async (...args) => {
        calls.sends.push(args);
        return { ok: true, status: 200, body: { messages: [{ id: 'mock-message' }] } };
      },
    },
  };
  const exports = {};
  const fakeFetch = async (_url, options) => {
    calls.requests.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ messages: [{ id: 'mock-button' }] }) };
  };
  new Function('require', 'exports', 'process', 'fetch',
    compile(new URL('./whatsapp-send.ts', import.meta.url)))((name) => {
    if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
    return stubs[name];
  }, exports, { env: { WHATSAPP_API_URL: 'https://example.invalid/123456/messages', WHATSAPP_TOKEN: 'test' } }, fakeFetch);
  const res = {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
  };
  return { calls, handler: exports.default, res };
}

test('preserves BSUIDs for replies and their conversation history', async () => {
  const state = setup();
  await state.handler({ method: 'POST', body: { to: 'CL.abc123', text: 'Hola' } }, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.deepEqual(state.calls.sends, [['CL.abc123', 'Hola', 'bsuid']]);
  assert.equal(state.calls.inserts[0].from_number, 'CL.abc123');
});

test('preserves existing phone replies and rejects malformed identifiers', async () => {
  const phone = setup();
  await phone.handler({ method: 'POST', body: { to: '+56 9 1234 5678', text: 'Hola' } }, phone.res);
  assert.deepEqual(phone.calls.sends, [['56912345678', 'Hola', 'phone']]);
  assert.equal(phone.calls.inserts[0].from_number, '56912345678');

  const invalid = setup();
  await invalid.handler({ method: 'POST', body: { to: 'CL.invalid-id12345678', text: 'Hola' } }, invalid.res);
  assert.equal(invalid.res.statusCode, 400);
  assert.equal(invalid.calls.sends.length, 0);
  assert.equal(invalid.calls.inserts.length, 0);
});

test('uses the recipient field for BSUID button requests', async () => {
  const state = setup();
  await state.handler({ method: 'POST', body: { to: 'CL.abc123', buttonPayload: 'choice', buttonTitle: 'Sí' } }, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.calls.requests[0].recipient, 'CL.abc123');
  assert.equal('to' in state.calls.requests[0], false);
  assert.equal(state.calls.inserts[0].from_number, 'CL.abc123');
});

test('the text sender uses Meta recipient for BSUID and to for phone', async () => {
  const requests = [];
  const exports = {};
  const fakeFetch = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => '{}' };
  };
  new Function('require', 'exports', 'process', 'fetch',
    compile(new URL('../../../utils/sendWhatsapp.ts', import.meta.url)))((name) => {
    if (name !== './whatsappRecipient') throw new Error(`Unexpected dependency: ${name}`);
    return recipients;
  }, exports, { env: { WHATSAPP_API_URL: 'https://example.invalid', WHATSAPP_TOKEN: 'test' } }, fakeFetch);
  await exports.sendWhatsAppMessage('CL.abc123', 'Hola', 'bsuid');
  await exports.sendWhatsAppMessage('56912345678', 'Hola');
  assert.equal(requests[0].recipient, 'CL.abc123');
  assert.equal('to' in requests[0], false);
  assert.equal(requests[1].to, '56912345678');
  assert.equal('recipient' in requests[1], false);
});

test('conversation lookup keeps a BSUID separate from the phone history', async () => {
  const rows = [
    { from_number: '56912345678', text_body: 'Teléfono' },
    { from_number: 'CL.abc123', text_body: 'Identificador' },
  ];
  let filter;
  const query = {
    select() { return this; },
    order() { return this; },
    eq(column, value) { filter = { column, value }; return this; },
    limit() { return this; },
    then(resolve, reject) {
      return Promise.resolve({ data: rows.filter((row) => row.from_number === filter.value), error: null }).then(resolve, reject);
    },
  };
  const exports = {};
  new Function('require', 'exports', compile(new URL('./whatsapp-messages.ts', import.meta.url)))((name) => {
    if (name !== '@/server/supabase') throw new Error(`Unexpected dependency: ${name}`);
    return { from: () => query };
  }, exports);
  const res = {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await exports.default({ method: 'GET', query: { phone: 'CL.abc123' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(filter, { column: 'from_number', value: 'CL.abc123' });
  assert.deepEqual(res.body.messages, [rows[1]]);
});

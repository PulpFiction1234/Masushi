import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('./localOrderWhatsApp.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const config = {
  WHATSAPP_PHONE_NUMBER_ID: '12345',
  WHATSAPP_ACCESS_TOKEN: 'token',
  WHATSAPP_LOCAL_NUMBER: '56912345678',
  WHATSAPP_LOCAL_TEMPLATE: 'nuevo_pedido_local',
  WHATSAPP_LOCAL_LANGUAGE: 'es_CL',
};
const payload = {
  orderId: 123, customerName: 'Cliente', customerPhone: '555', address: 'Retiro',
  detail: 'Producto\nOtro', totalLabel: '$1000',
};

function setup(env = config, reply = { messages: [{ id: 'wamid.example' }] }, ok = true) {
  const calls = [];
  const exports = {};
  new Function('exports', 'process', 'fetch', compiled)(exports, { env }, async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return { ok, status: ok ? 200 : 400, json: async () => reply };
  });
  return { ...exports, calls };
}

test('sends one approved template only to the configured local number', async () => {
  const state = setup();
  const result = await state.notifyLocalNewOrder(payload);
  assert.equal(result.ok, true);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].url, 'https://graph.facebook.com/v27.0/12345/messages');
  assert.equal(state.calls[0].body.to, `+${config.WHATSAPP_LOCAL_NUMBER}`);
  assert.equal(state.calls[0].body.biz_opaque_callback_data, 'local-order:123');
  assert.equal(state.calls[0].body.template.name, config.WHATSAPP_LOCAL_TEMPLATE);
  assert.equal(state.calls[0].body.template.language.code, 'es_CL');
  assert.deepEqual(state.calls[0].body.template.components[0].parameters.map(p => p.text),
    ['123', 'Cliente', '555', 'Retiro', 'Producto Otro', '$1000', 'Sin extras', 'Sin observaciones']);
});

test('rejects invalid configuration before making a request', async () => {
  for (const env of [
    { ...config, WHATSAPP_ACCESS_TOKEN: 'token\n' },
    { ...config, WHATSAPP_LOCAL_NUMBER: '+56912345678' },
    { ...config, WHATSAPP_LOCAL_NUMBER: '056912345678' },
    { ...config, WHATSAPP_PHONE_NUMBER_ID: '../bad' },
  ]) {
    const state = setup(env);
    await assert.rejects(() => state.notifyLocalNewOrder(payload), /Invalid or missing|Invalid WHATSAPP/);
    assert.equal(state.calls.length, 0);
  }
});

test('surfaces provider rejection and never retries ambiguous responses', async () => {
  const rejected = setup(config, { error: { code: 131000, message: 'private' } }, false);
  assert.deepEqual(await rejected.notifyLocalNewOrder(payload),
    { ok: false, status: 400, body: { error: { code: 131000 } } });
  assert.equal(rejected.calls.length, 1);
  const malformed = setup(config, {});
  await assert.rejects(() => malformed.notifyLocalNewOrder(payload), /no message ID/);
  assert.equal(malformed.calls.length, 1);
});

test('preserves a provider quality-assessment status without reporting delivery', async () => {
  const state = setup(config, { messages: [{ id: 'wamid.example', message_status: 'held_for_quality_assessment' }] });
  const result = await state.notifyLocalNewOrder(payload);
  assert.equal(result.body.messages[0].message_status, 'held_for_quality_assessment');
});

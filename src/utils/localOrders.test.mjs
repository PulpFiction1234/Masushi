import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync(new URL('./localOrders.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const helpers = {};
new Function('exports', compiled)(helpers);

test('reads shared receipt timestamps in either supported relationship shape', () => {
  assert.equal(helpers.enteredAt({ local_order_receipts: { entered_at: '2026-12-19T00:00:00Z' } }), '2026-12-19T00:00:00Z');
  assert.equal(helpers.enteredAt({ local_order_receipts: [{ entered_at: '2026-12-19T00:00:00Z' }] }), '2026-12-19T00:00:00Z');
  assert.equal(helpers.enteredAt({ local_order_receipts: null }), null);
});

test('only constructs WhatsApp links from normalized international digits', () => {
  assert.equal(helpers.whatsappPhone('56912345678'), '56912345678');
  assert.equal(helpers.whatsappPhone('+56912345678'), null);
  assert.equal(helpers.whatsappPhone('56912345678 ext 2'), null);
  assert.equal(helpers.whatsappPhone(''), null);
});

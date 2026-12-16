import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import ts from 'typescript';

function setup() {
  const writes = [];
  let error = null;
  const admin = {
    from(table) {
      assert.equal(table, 'whatsapp_account_events');
      return { upsert: async (rows, options) => {
        writes.push({ rows, options });
        return { error };
      } };
    },
  };
  const source = fs.readFileSync(new URL('./whatsappAccountEvents.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  const exports = {};
  new Function('require', 'exports', code)((name) => {
    if (name === 'crypto') return crypto;
    if (name === '@/server/supabase') return admin;
    throw new Error(`Unexpected dependency: ${name}`);
  }, exports);
  return { ...exports, writes, fail: () => { error = new Error('Database unavailable'); } };
}

test('saves account restrictions without phone numbers and deduplicates replayed events', async () => {
  const state = setup();
  const change = { field: 'account_update', value: {
    event: 'ACCOUNT_RESTRICTION', phone_number: 'private-phone',
    restriction_info: [
      { restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING', expiration: 1800000000, remediation: 'private text' },
      { restriction_type: 'RESTRICTED_ADD_PHONE_NUMBER_ACTION' },
    ],
  } };
  const body = { entry: [{ id: 'account-id', time: 1700000000, changes: [change, change] }] };
  await state.saveAccountUpdateEvents(body);
  assert.equal(state.writes[0].rows.length, 1);
  const row = state.writes[0].rows[0];
  assert.equal(row.event, 'ACCOUNT_RESTRICTION');
  assert.deepEqual(row.restrictions, [
    { restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING', expiration: 1800000000 },
    { restriction_type: 'RESTRICTED_ADD_PHONE_NUMBER_ACTION', expiration: null },
  ]);
  assert.equal(JSON.stringify(row).includes('private'), false);
  assert.deepEqual(state.writes[0].options, { onConflict: 'event_key', ignoreDuplicates: true });
  await state.saveAccountUpdateEvents(body);
  assert.equal(state.writes[1].rows[0].event_key, row.event_key);
});

test('stores violation and ban information and ignores other webhook fields', async () => {
  const state = setup();
  await state.saveAccountUpdateEvents({ entry: [{ id: 'account-id', time: 1700000000, changes: [
    { field: 'messages', value: { event: 'ignored' } },
    { field: 'account_update', value: { event: 'ACCOUNT_VIOLATION', violation_info: { violation_type: 'SPAM' } } },
    { field: 'account_update', value: { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'REINSTATE', waba_ban_date: 'April 17, 2025' } } },
  ] }] });
  assert.equal(state.writes[0].rows.length, 2);
  assert.equal(state.writes[0].rows[0].violation_type, 'SPAM');
  assert.equal(state.writes[0].rows[1].ban_state, 'REINSTATE');
  assert.equal(state.writes[0].rows[1].ban_date, 'April 17, 2025');
});

test('propagates database failures and rejects invalid account events', async () => {
  const state = setup();
  await assert.rejects(() => state.saveAccountUpdateEvents({ entry: [{ changes: [
    { field: 'account_update', value: { event: 'ACCOUNT_RESTRICTION' } },
  ] }] }), /Invalid WhatsApp account update/);
  state.fail();
  await assert.rejects(() => state.saveAccountUpdateEvents({ entry: [{ id: 'id', time: 1700000000, changes: [
    { field: 'account_update', value: { event: 'ACCOUNT_VIOLATION' } },
  ] }] }), /Database unavailable/);
});

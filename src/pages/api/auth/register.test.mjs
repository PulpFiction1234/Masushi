import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function compile(path, require) {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', 'console', compiled)(require, exports, { ...console, log() {}, error() {} });
  return exports;
}

const birthdayHelpers = compile('../../../utils/birthday.ts', () => { throw new Error('Unexpected dependency'); });

function setup({ existing = false, profileBirthday = null, pendingBirthday = null, failWrite = false, confirmed = false } = {}) {
  const calls = { upserts: [], updates: [], creates: [], verifications: 0 };
  const profile = { birthday: profileBirthday };
  const user = { id: 'user-1', email: 'client@example.com', email_confirmed_at: confirmed ? '2026-01-01' : null, user_metadata: pendingBirthday ? { registration_birthday: pendingBirthday } : {} };
  const admin = {
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: existing ? [user] : [] }, error: null }),
        createUser: async (data) => { calls.creates.push(data); return { data: { user }, error: null }; },
        updateUserById: async () => ({ error: null }),
      },
      resend: async () => { calls.verifications++; return { error: null }; },
    },
    from(table) {
      assert.equal(table, 'profiles');
      return {
        upsert: async (data, options) => {
          calls.upserts.push({ data, options });
          return { error: failWrite ? new Error('write failed') : null };
        },
        update(data) {
          return {
            eq(column, id) {
              assert.equal(column, 'id');
              assert.equal(id, 'user-1');
              return {
                is: async (field, value) => {
                  assert.equal(field, 'birthday');
                  assert.equal(value, null);
                  calls.updates.push(data);
                  if (profile.birthday === null) profile.birthday = data.birthday;
                  return { error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  const stubs = {
    '@/server/supabase': { __esModule: true, default: admin },
    '@/server/customVerification': { __esModule: true, default: async () => { throw new Error('Unexpected fallback'); } },
    '@/utils/name': { buildFullName: () => 'Ana Pérez' },
    '@/utils/strings': { ensureSupabasePassword: (value) => value },
    '@/utils/birthday': birthdayHelpers,
  };
  const handler = compile('./register.ts', (name) => {
    if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
    return stubs[name];
  }).default;
  const req = { method: 'POST', body: { email: 'client@example.com', password: '1234', name: 'Ana', phone: '12345678' } };
  const res = { statusCode: 0, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  return { handler, req, res, calls, profile };
}

test('registration saves the optional birthday to the newly created profile', async () => {
  const state = setup();
  state.req.body.birthday = '2000-02-29';
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.calls.upserts[0].data.id, 'user-1');
  assert.equal(state.calls.upserts[0].data.birthday, '2000-02-29');
  assert.equal(state.calls.upserts[0].options.ignoreDuplicates, true);
  assert.equal(state.calls.creates[0].user_metadata.registration_birthday, '2000-02-29');
  assert.equal(state.profile.birthday, '2000-02-29');
  assert.equal(state.calls.verifications, 1);
});

test('unverified account retries do not let an unauthenticated request set a birthday', async () => {
  const state = setup({ existing: true, profileBirthday: '1990-01-01' });
  state.req.body.birthday = '2000-02-29';
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.profile.birthday, '1990-01-01');
  assert.equal(state.calls.upserts.length, 0);
  assert.equal(state.res.body.birthdayNotSaved, true);
});

test('a retry can restore only the original birthday captured during registration', async () => {
  const state = setup({ existing: true, pendingBirthday: '1990-01-01' });
  state.req.body.birthday = '2000-02-29';
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 200);
  assert.equal(state.profile.birthday, '1990-01-01');
  assert.equal(state.res.body.birthdayNotSaved, true);
});

test('registration can omit birthday and rejects invalid or future dates before creating accounts', async () => {
  const omitted = setup();
  await omitted.handler(omitted.req, omitted.res);
  assert.equal(omitted.res.statusCode, 200);
  assert.equal(omitted.calls.upserts.length, 0);
  for (const date of ['2025-02-29', '9999-12-31', 123]) {
    const state = setup();
    state.req.body.birthday = date;
    await state.handler(state.req, state.res);
    assert.equal(state.res.statusCode, 400);
    assert.equal(state.calls.creates.length, 0);
  }
});

test('profile storage failure is reported without sending verification', async () => {
  const state = setup({ failWrite: true });
  state.req.body.birthday = '2000-02-29';
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 500);
  assert.equal(state.calls.verifications, 0);
});

test('verified accounts are never modified through registration', async () => {
  const state = setup({ existing: true, confirmed: true, profileBirthday: '1990-01-01' });
  state.req.body.birthday = '2000-02-29';
  await state.handler(state.req, state.res);
  assert.equal(state.res.statusCode, 409);
  assert.equal(state.calls.upserts.length, 0);
  assert.equal(state.profile.birthday, '1990-01-01');
});

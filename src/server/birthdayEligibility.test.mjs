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
  new Function('require', 'exports', compiled)(require, exports);
  return exports;
}

const birthday = compile('../utils/birthday.ts', () => { throw new Error('Unexpected dependency'); });

function setup(profile, error = null) {
  const queries = [];
  const admin = {
    from(table) {
      queries.push(table);
      assert.equal(table, 'profiles');
      return {
        select(columns) { assert.equal(columns, 'birthday'); return this; },
        eq(column, value) { assert.equal(column, 'id'); assert.equal(value, 'user-1'); return this; },
        maybeSingle: async () => ({ data: profile, error }),
      };
    },
  };
  const eligibilityModule = compile('./birthdayEligibility.ts', (name) => {
    if (name === './supabase') return { __esModule: true, default: admin };
    if (name === '@/utils/birthday') return birthday;
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return { ...eligibilityModule, queries };
}

test('a registered birthday is eligible in its week without account age or orders', async () => {
  const state = setup({ birthday: '2000-12-30' });
  const result = await state.computeBirthdayEligibility('user-1', new Date('2026-12-30T15:00:00Z'));
  assert.equal(result.eligibleNow, true);
  assert.equal(result.discountPercent, 20);
  assert.deepEqual(result.requirements, { hasBirthday: true });
  assert.deepEqual(state.queries, ['profiles']);
});

test('eligibility still requires a birthday and its birthday week', async () => {
  const reference = new Date('2026-12-30T15:00:00Z');
  assert.equal((await setup({ birthday: null }).computeBirthdayEligibility('user-1', reference)).eligibleNow, false);
  assert.equal((await setup({ birthday: '2000-06-15' }).computeBirthdayEligibility('user-1', reference)).eligibleNow, false);
  await assert.rejects(setup(null, new Error('profile failed')).computeBirthdayEligibility('user-1', reference), /profile failed/);
});

test('registration dates must be real and not future in Chile', () => {
  const reference = new Date('2026-12-30T02:30:00Z');
  assert.equal(birthday.isValidBirthday('2000-02-29', reference), true);
  assert.equal(birthday.isValidBirthday('2025-02-29', reference), false);
  assert.equal(birthday.isValidBirthday('2026-12-29', reference), true);
  assert.equal(birthday.isValidBirthday('2026-12-30', reference), false);
  assert.equal(birthday.isValidBirthday('0000-01-01', reference), false);
  assert.equal(birthday.isValidBirthday('2026-13-01', reference), false);
});

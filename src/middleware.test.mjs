import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

function setup({ user = { id: 'user-id' }, authError = null, profile = null, profileError = null } = {}) {
  const calls = [];
  const supabase = {
    auth: { getUser: async () => ({ data: { user }, error: authError }) },
    from(table) {
      calls.push({ table });
      return {
        select() { return this; },
        eq(column, value) { calls.push({ column, value }); return this; },
        async maybeSingle() { return { data: profile, error: profileError }; },
      };
    },
  };
  class NextResponse {
    constructor(body, options) { this.body = body; this.status = options.status; }
    static next() { return { status: 200 }; }
    static redirect(url) { return { status: 307, url: String(url) }; }
  }
  const stubs = {
    '@supabase/auth-helpers-nextjs': { createMiddlewareClient: () => supabase },
    'next/server': { NextResponse },
  };
  const source = fs.readFileSync(new URL('./middleware.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  const mockedRequire = (name) => {
    if (!(name in stubs)) throw new Error(`Unexpected dependency: ${name}`);
    return stubs[name];
  };
  const errors = [];
  new Function('require', 'exports', 'console', compiled)(mockedRequire, exports, {
    ...console, error: (...args) => errors.push(args),
  });
  const request = (pathname) => ({
    nextUrl: { pathname, clone: () => new URL(`https://example.com${pathname}`) },
  });
  return { middleware: exports.middleware, request, calls, errors };
}

test('requires a verified user before accessing admin routes', async () => {
  const state = setup({ user: null, authError: { message: 'No session' } });
  assert.equal((await state.middleware(state.request('/api/admin/clientes'))).status, 401);
  const page = await state.middleware(state.request('/admin'));
  assert.equal(page.status, 307);
  assert.equal(new URL(page.url).pathname, '/login');
  const localPage = await state.middleware(state.request('/admin/pedidos-local'));
  assert.equal(new URL(localPage.url).pathname, '/acceso-local');
  assert.equal(state.calls.length, 0);
});

test('only profiles marked as administrators can access admin routes', async () => {
  for (const profile of [null, { role: 'user', is_admin: false }]) {
    const state = setup({ profile });
    assert.equal((await state.middleware(state.request('/api/admin/clientes'))).status, 403);
  }
  for (const profile of [{ role: 'admin', is_admin: false }, { role: 'user', is_admin: true }]) {
    const state = setup({ profile });
    assert.equal((await state.middleware(state.request('/admin'))).status, 200);
    assert.deepEqual(state.calls, [{ table: 'profiles' }, { column: 'id', value: 'user-id' }]);
  }
});

test('profile lookup errors fail closed and are logged', async () => {
  const state = setup({ profileError: { code: 'DB_ERROR' } });
  assert.equal((await state.middleware(state.request('/api/admin/clientes'))).status, 503);
  assert.equal(state.errors.length, 1);
});

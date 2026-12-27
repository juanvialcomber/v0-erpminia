import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
import * as closurePreviewIsolation from '../lib/maintenance/closure-preview-isolation.mjs';

const require = createRequire(import.meta.url);
const { NextRequest, NextResponse } = require('next/server');
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const unexpected = (name) => () => { throw new Error('Unexpected dependency: ' + name); };
const request = (path, init) => new NextRequest('https://motil.example' + path, init);
const quiet = { log() {}, error() {}, warn() {} };

// Execute the repository's real TypeScript handler in isolation. Only named,
// synthetic dependencies are supplied; unexpected imports/calls fail the test.
function fixture(path, imports, env = {}) {
  const source = read(path);
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: path,
  });
  const module = { exports: {} };
  runInNewContext(outputText, {
    module, exports: module.exports,
    require(name) {
      if (!Object.hasOwn(imports, name)) throw new Error('Unexpected import ' + name);
      return imports[name];
    },
    process: { env }, console: quiet, URL, Headers, Buffer,
  }, { filename: path, timeout: 1000 });
  return module.exports;
}

const identity = { user: { id: 'test-user', organization_id: 'test-org' }, organizationId: 'test-org', role: 'viewer', source: 'supabase' };

function guardFixture(context, rows = []) {
  const queries = [];
  const db = { from(table) {
    const where = {};
    const chain = {
      select() { return chain; },
      eq(key, value) { where[key] = value; return chain; },
      order() { return chain; }, limit() { return chain; },
      async maybeSingle() {
        queries.push({ table, where: { ...where } });
        if (table === 'auth_profile_identity_links') return { data: null };
        if (table !== 'user_roles') throw new Error('Unexpected table ' + table);
        return { data: rows.find((r) => r.user_id === where.user_id && r.organization_id === where.organization_id) || null };
      },
    };
    return chain;
  } };
  const guard = fixture('lib/api/guard.ts', {
    'next/server': { NextRequest, NextResponse },
    '@/lib/api/auth-session': { resolveAuthContext: async () => context },
    '@/lib/supabase-server': { getSupabaseServerClient: () => db },
  });
  return { guard, queries };
}

function adminUsers(guard, list = unexpected('listOrganizationUsers')) {
  return fixture('app/api/admin/users/route.ts', {
    'next/server': { NextRequest, NextResponse },
    '@/lib/api/guard': guard,
    '@/lib/supabase-server': { getSupabaseServerClient: unexpected('admin write client') },
    '@/lib/auth/patagua-email-policy': { isAuthorizedPataguaEmail: unexpected('email policy') },
    '@/lib/api/admin-data': {
      createOrganizationUser: unexpected('create'), deleteOrganizationUser: unexpected('delete'),
      updateOrganizationUserRole: unexpected('update'), listOrganizationUsers: list,
    },
  });
}

test('admin users API denies unauthenticated requests before data access', async () => {
  const { guard, queries } = guardFixture(null);
  const response = await adminUsers(guard).GET(request('/api/admin/users'));
  assert.equal(response.status, 401);
  assert.equal(queries.length, 0);
});

test('admin users API denies a viewer with an admin role in another organization', async () => {
  const { guard, queries } = guardFixture(identity, [
    { user_id: 'test-user', organization_id: 'other-org', role: 'admin' },
    { user_id: 'test-user', organization_id: 'test-org', role: 'viewer' },
  ]);
  const response = await adminUsers(guard).GET(request('/api/admin/users'));
  assert.equal(response.status, 403);
  assert.equal(queries.at(-1).table, 'user_roles');
  assert.equal(queries.at(-1).where.organization_id, 'test-org');
  assert.equal(queries.at(-1).where.user_id, 'test-user');
});

test('webhook checks actual HMAC, rejects missing/altered signatures and missing secret', async () => {
  const secret = 'test-only-webhook-secret';
  const payload = JSON.stringify({ type: 'test-event', record: { id: 'synthetic' } });
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  const endpoint = (env) => fixture('app/api/sostenibilidad/webhooks/event-listener/route.ts', {
    'next/server': { NextRequest, NextResponse }, crypto: require('node:crypto'),
  }, env);
  const send = (handler, body, sig) => handler.POST(request('/api/sostenibilidad/webhooks/event-listener', {
    method: 'POST', body, headers: sig ? { 'x-signature': sig } : {},
  }));
  const handler = endpoint({ WEBHOOK_SECRET: secret });
  assert.equal((await send(handler, payload, signature)).status, 200);
  assert.equal((await send(handler, payload + ' ', signature)).status, 401);
  assert.equal((await send(handler, payload, 'bad')).status, 401);
  assert.equal((await send(handler, payload)).status, 401);
  assert.equal((await send(endpoint({}), payload, signature)).status, 503);
});

function proxyFixture(user, env = {}, createServerClient = () => ({ auth: { getUser: async () => ({ data: { user } }) } })) {
  return fixture('proxy.ts', {
    'next/server': { NextRequest, NextResponse },
    '@supabase/supabase-js': { createClient: unexpected('privileged Supabase client') },
    '@supabase/ssr': { createServerClient },
    '@/lib/auth/signed-session': { verifyCustomSession: async () => null },
    '@/lib/maintenance/viewer-mode': { resolveMaintenanceViewerMode: unexpected('viewer mode') },
    '@/lib/maintenance/closure-preview-isolation.mjs': closurePreviewIsolation,
    '@/lib/i18n/dictionaries': { LOCALE_COOKIE: 'motil_locale', LOCALE_HEADER: 'x-motil-locale' },
  }, { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-only-placeholder', VERCEL_ENV: 'production', ...env });
}

test('proxy redirects unauthenticated setup and preserves requested path', async () => {
  const res = await proxyFixture(null).proxy(request('/setup?source=test'));
  assert.equal(res.status, 307);
  const loc = new URL(res.headers.get('location'));
  assert.equal(loc.pathname, '/auth/login');
  assert.equal(loc.searchParams.get('redirect'), '/setup?source=test');
});

test('actual proxy blocks an unqualified closure preview before auth or database access', async () => {
  const candidate = proxyFixture(null, {
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: 'fix/preventive-close-semantics',
  }, unexpected('Supabase auth client before isolation'));
  for (const route of ['/setup', '/api/health', '/en/dashboard']) {
    const res = await candidate.proxy(request(route));
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'QA_PREVIEW_CONFIG_REQUIRED');
    assert.match(res.headers.get('content-security-policy'), /(?:^|;)\s*object-src 'none'(?:;|$)/);
  }
});

test('non-admin user administration page renders access denial, not management controls', () => {
  const jsx = (type, props) => ({ type, props: props || {} });
  const component = (name) => name;
  const page = fixture('app/dashboard/admin/users/page.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: { useState: (value) => [value, unexpected('state mutation')] },
    'lucide-react': { AlertCircle: component('AlertCircle'), Plus: component('Plus'), X: component('X') },
    '@/hooks/use-auth': { useAuth: () => ({ user: { id: 'viewer' }, loading: false, role: 'viewer' }) },
    '@/components/ui/button': { Button: component('Button') },
    '@/components/ui/card': { Card: component('Card'), CardContent: component('CardContent') },
    '@/components/admin/create-user-form': { CreateUserForm: component('CreateUserForm') },
    '@/components/admin/users-list': { UsersList: component('UsersList') },
    '@/components/ui/page-header': {
      PageHeader: component('PageHeader'), PageHeaderContent: component('PageHeaderContent'),
      PageHeaderDescription: component('PageHeaderDescription'), PageHeaderEyebrow: component('PageHeaderEyebrow'),
      PageHeaderTitle: component('PageHeaderTitle'),
    },
  });
  const rendered = JSON.stringify(page.default());
  assert.match(rendered, /Acceso denegado/);
  assert.doesNotMatch(rendered, /UsersList|CreateUserForm|Nuevo usuario/);
});

test('authenticated dashboard request passes the actual proxy', async () => {
  const res = await proxyFixture({ id: 'authenticated-user' }).proxy(request('/dashboard'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('location'), null);
  assert.equal(res.headers.get('x-middleware-next'), '1');
});

// The fixture models the live user_roles self-read policy and applies the
// repository's actual identity bridge function. The policy definition is
// explicitly recorded here, not executed against production.
test('role membership RLS exposes only linked self and rejects unauthorized writes', async () => {
  const db = new PGlite();
  const current = '00000000-0000-4000-8000-000000000001';
  const linked = '00000000-0000-4000-8000-000000000002';
  const other = '00000000-0000-4000-8000-000000000003';
  try {
    await db.exec(`
      create role authenticated; create role service_role; create role anon;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.role() returns text language sql stable as $$select current_user::text$$;
      grant usage on schema auth to authenticated, service_role, anon;
      create table public.auth_profile_identity_links(auth_user_id uuid primary key,profile_id uuid);
      create table public.user_roles(user_id uuid,organization_id text,role text);
      grant select on public.auth_profile_identity_links to authenticated;
      grant select,insert,update,delete on public.user_roles to authenticated,anon;
      alter table public.auth_profile_identity_links enable row level security;
      create policy auth_profile_identity_links_select_own on public.auth_profile_identity_links for select to authenticated using (auth_user_id = auth.uid());
      alter table public.user_roles enable row level security;
    `);
    await db.exec(read('supabase/migrations/20260828014500_bridge_service_role_application_identity.sql'));
    // Live catalog 26 Dec 2026: one SELECT-only authenticated self policy.
    await db.exec('create policy user_roles_self_read on public.user_roles for select to authenticated using (user_id = (select current_application_user_id()));');
    await db.query('insert into public.auth_profile_identity_links values($1,$2)', [current, linked]);
    await db.query("insert into public.user_roles values($1,'mine','viewer'),($2,'other','admin')", [linked, other]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [current]);
    await db.exec('set role authenticated');
    const { rows } = await db.query('select user_id,role from public.user_roles');
    assert.deepEqual(rows, [{ user_id: linked, role: 'viewer' }]);
    const changed = await db.query("update public.user_roles set role='admin' returning role");
    assert.equal(changed.rows.length, 0);
    await db.exec('reset role; set role anon');
    assert.equal((await db.query('select * from public.user_roles')).rows.length, 0);
  } finally { await db.close(); }
});

function permissionsFixture(guard, list) {
  return fixture('app/api/admin/permissions/route.ts', {
    'next/server': { NextRequest, NextResponse },
    '@/lib/api/guard': guard,
    '@/lib/api/admin-data': { listUserPermissions: list },
  });
}

test('admin permissions API reads only the authorized organization and selected user', async () => {
  const expected = { organizationId: 'test-org', userId: 'selected-user' };
  let actual;
  const { guard } = guardFixture({ ...identity, role: 'admin' });
  const list = async (input) => { actual = input; return [{ id: 'synthetic', module: 'test', action: 'read' }]; };
  const response = await permissionsFixture(guard, list).GET(request('/api/admin/permissions?user_id=selected-user'));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
  assert.equal((await response.json()).permissions[0].id, 'synthetic');
});

test('viewer cannot read admin permissions for someone else; role tables are server-only', async () => {
  const { guard } = guardFixture(identity, []);
  const response = await permissionsFixture(guard, unexpected('permission data')).GET(request('/api/admin/permissions?user_id=other-user'));
  assert.equal(response.status, 403);
  const migration = read('supabase/migrations/20260827145500_close_client_grants_rls_no_policy.sql');
  const tableNames = [...new Set([...migration.matchAll(/revoke all on table public\.(\w+) from anon, authenticated;/g)].map((x) => x[1]))];
  assert.ok(tableNames.includes('role_permissions') && tableNames.includes('permissions'));
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    for (const table of tableNames) {
      await db.exec(`create table public.${table}(id int); grant all on public.${table} to anon,authenticated;`);
    }
    await db.exec(migration);
    for (const table of ['permissions','role_permissions']) {
      for (const role of ['anon','authenticated']) {
        assert.equal((await db.query('select has_table_privilege($1,$2,\'SELECT\') as allowed',[role,'public.'+table])).rows[0].allowed,false);
      }
      assert.equal((await db.query("select has_table_privilege('service_role',$1,'SELECT') as allowed",['public.'+table])).rows[0].allowed,true);
    }
  } finally { await db.close(); }
});

async function configuredHeaders() {
  const config = require('../next.config.js');
  const rules = await config.headers();
  return new Map(rules.find((r) => r.source === '/:path*').headers.map(({ key, value }) => [key.toLowerCase(),value]));
}

test('frame protections permit same-origin embedding only, not cross-origin framing', async () => {
  const headers = await configuredHeaders();
  assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.match(headers.get('content-security-policy'), /(?:^|;)\s*frame-ancestors 'self'(?:;|$)/);
});

test('actual proxy response enforces CSP with object-src none and same-origin framing', async () => {
  const res = await proxyFixture(null).proxy(request('/setup'));
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /(?:^|;)\s*object-src 'none'(?:;|$)/);
  assert.match(csp, /(?:^|;)\s*frame-ancestors 'self'(?:;|$)/);
  assert.match(csp, /(?:^|;)\s*default-src 'self'(?:;|$)/);
});

test('CSP connect-src allows same-origin blob fetches needed by GLTFLoader embedded textures without widening to data:', async () => {
  const res = await proxyFixture(null).proxy(request('/setup'));
  const proxyCsp = res.headers.get('content-security-policy');
  const configCsp = (await configuredHeaders()).get('content-security-policy');
  for (const csp of [proxyCsp, configCsp]) {
    assert.ok(csp, 'CSP header must be present');
    const directive = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('connect-src '));
    assert.ok(directive, 'connect-src directive must exist');
    assert.match(directive, /(?:^|\s)blob:(?:\s|$)/, 'connect-src must allow blob: for Three.js ImageBitmapLoader texture fetch');
    assert.doesNotMatch(directive, /(?:^|\s)data:(?:\s|$)/, 'connect-src must not be widened to data:');
  }
});

test('configured content type sniffing protection is nosniff', async () => {
  assert.equal((await configuredHeaders()).get('x-content-type-options'), 'nosniff');
});

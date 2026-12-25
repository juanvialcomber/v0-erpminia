import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';

test('database UUID inputs retain the canonical hex-string acceptance contract', () => {
  for (const value of ['00000000-0000-0000-0000-000000000000', 'AABBCCDD-1234-0000-1234-001122334455', 'eaea81f7-21db-40a4-8905-1e02f41c65f7']) {
    assert.equal(z.guid().safeParse(value).success, true);
  }
  for (const value of ['no-id', '00000000000000000000000000000000', '00000000-0000-0000-0000-00000000000z', ' 00000000-0000-0000-0000-000000000000', null]) {
    assert.equal(z.guid().safeParse(value).success, false);
  }
  const routes = ['app/api/cron/weather-capture/route.ts', 'app/api/maintenance/availability/review/reconcile/route.ts', 'app/api/maintenance/recovery-commitments/route.ts'];
  for (const route of routes) {
    const source = readFileSync(new URL('../' + route, import.meta.url), 'utf8');
    assert.match(source, /z\.guid\(\)/);
    assert.doesNotMatch(source, /z\.string\(\)\.uuid\(\)/);
  }
});

test('document validation still exposes field issues on HTTP 400', () => {
  const invalid = z.object({ documentId: z.guid() }).safeParse({ documentId: 'invalid' });
  assert.equal(invalid.success, false);
  assert.deepEqual(invalid.error.issues[0].path, ['documentId']);
  const routes = ['bulk-update-tags', 'export', 'search-advanced', 'update-tags'];
  for (const route of routes) {
    const source = readFileSync(new URL('../app/api/documents/' + route + '/route.ts', import.meta.url), 'utf8');
    assert.match(source, /details: error\.issues[^\n]*status: 400/);
    assert.doesNotMatch(source, /details: error\.errors/);
  }
});

test('inspection form resolver rejects invalid values and preserves valid form data', async () => {
  const schema = z.object({ name: z.string().trim().min(3, 'Ingresa al menos 3 caracteres') });
  const resolve = zodResolver(schema);
  const options = { fields: {}, criteriaMode: 'firstError', shouldUseNativeValidation: false };
  const invalid = await resolve({ name: ' a ' }, {}, options);
  assert.equal(invalid.errors.name.message, 'Ingresa al menos 3 caracteres');
  assert.deepEqual(invalid.values, {});
  const valid = await resolve({ name: ' Mina ' }, {}, options);
  assert.deepEqual(valid, { errors: {}, values: { name: 'Mina' } });
});

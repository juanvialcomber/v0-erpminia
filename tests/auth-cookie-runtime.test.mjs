import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { buildAuthCookiePayload, createAuthCookieValue, verifyAuthCookieValue } from '../lib/auth-cookie.ts';

const keys = ['AUTH_COOKIE_SECRET', 'SUPABASE_JWT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY'];
const secret = 'test-auth-cookie-secret';
const makePayload = (maxAgeSeconds) => buildAuthCookiePayload({
  user: { id: 'user-123', email: 'juan@example.com', full_name: 'Juan Perez', organization_id: 'org-1' },
  role: 'admin', sessionToken: 'user-123-1700000000000', maxAgeSeconds,
});

async function withSecrets(values, action) {
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const key of keys) {
      if (values[key] === undefined) delete process.env[key];
      else process.env[key] = values[key];
    }
    await action();
  } finally {
    for (const key of keys) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  }
}

test('signed auth cookie preserves the original identity and session assertions', async () => {
  await withSecrets({ AUTH_COOKIE_SECRET: secret }, async () => {
    const payload = makePayload(60);
    const token = await createAuthCookieValue(payload);
    const parsed = await verifyAuthCookieValue(token);
    assert.ok(parsed);
    assert.equal(parsed.user.id, 'user-123');
    assert.equal(parsed.user.email, 'juan@example.com');
    assert.equal(parsed.role, 'admin');
    assert.equal(parsed.session_token, 'user-123-1700000000000');
    assert.deepEqual(parsed, payload);
    assert.equal(payload.expires_at - payload.issued_at, 60_000);
    const defaultAge = makePayload();
    assert.equal(defaultAge.expires_at - defaultAge.issued_at, 7 * 24 * 3600 * 1000);
  });
});

test('auth cookie rejects missing, tampered, expired, malformed and wrong-key tokens', async () => {
  await withSecrets({ AUTH_COOKIE_SECRET: secret }, async () => {
    const payload = makePayload(60);
    const token = await createAuthCookieValue(payload);
    assert.equal(await verifyAuthCookieValue(), null);
    assert.equal(await verifyAuthCookieValue('unsigned'), null);
    assert.equal(await verifyAuthCookieValue('!invalid.!!!'), null);
    assert.equal(await verifyAuthCookieValue(token.replace(/^./, token[0] === 'A' ? 'B' : 'A')), null);
    const expired = await createAuthCookieValue({ ...payload, expires_at: Date.now() - 1000 });
    assert.equal(await verifyAuthCookieValue(expired), null);
    const content = '{not-json';
    const sig = createHmac('sha256', secret).update(content).digest('base64url');
    assert.equal(await verifyAuthCookieValue(Buffer.from(content).toString('base64url') + '.' + sig), null);
    for (const item of [null, {}, { ...payload, version: 2 }, { ...payload, user: {} }, { ...payload, session_token: null }, { ...payload, issued_at: 'yesterday' }, { ...payload, expires_at: 'tomorrow' }]) {
      assert.equal(await verifyAuthCookieValue(await createAuthCookieValue(item)), null);
    }
    process.env.AUTH_COOKIE_SECRET = 'different-test-key';
    assert.equal(await verifyAuthCookieValue(token), null);
  });
});

test('auth cookie fails closed without secrets and honors legacy fallback secrets', async () => {
  await withSecrets({}, async () => {
    await assert.rejects(createAuthCookieValue(makePayload(60)), /Missing auth cookie signing secret/);
    assert.equal(await verifyAuthCookieValue('not-a-valid-token'), null);
  });
  for (const fallback of ['SUPABASE_JWT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY']) {
    await withSecrets({ [fallback]: secret }, async () => {
      const payload = makePayload(60);
      assert.deepEqual(await verifyAuthCookieValue(await createAuthCookieValue(payload)), payload);
    });
  }
});

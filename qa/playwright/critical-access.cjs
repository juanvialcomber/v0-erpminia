const assert = require('node:assert/strict');

// These are real routes on the current MOTIL application, not historical
// Cypress testids. Every request is anonymous GET with redirects disabled.
const modules = Object.freeze([
  ['PRODUCTION', '/dashboard/produccion', '/api/produccion/canonical-overview'],
  ['WAREHOUSE', '/dashboard/bodega?status=negative', '/api/inventory/intelligence'],
  ['PURCHASES', '/dashboard/compras', '/api/procurement/overview'],
  ['ADMIN', '/dashboard/admin/permissions', '/api/admin/permissions'],
  ['INTELLIGENCE', '/dashboard/ia-operacional', '/api/produccion/inteligencia'],
  ['KPI', '/dashboard/kpi-dashboard', '/api/dashboard/kpi-dashboard'],
]);

function checkPrivatePage(status, location, origin, path, name) {
  assert.equal(status, 307, name + '_PAGE_NOT_DENIED');
  assert(location, name + '_MISSING_REDIRECT');
  const redirect = new URL(location, origin);
  assert.equal(redirect.origin, origin, name + '_REDIRECT_ORIGIN');
  assert.equal(redirect.pathname, '/auth/login', name + '_REDIRECT_PATH');
  assert.equal(redirect.searchParams.get('redirect'), path, name + '_RETURN_PATH');
}

async function checkCriticalAccess(request, origin) {
  const registration = await request.get(origin+'/auth/register', {maxRedirects:0});
  assert.equal(registration.status(), 307, 'REGISTRATION_NOT_ADMIN_ONLY');
  const destination = new URL(registration.headers().location, origin);
  assert.equal(destination.origin, origin, 'REGISTRATION_REDIRECT_ORIGIN');
  assert.equal(destination.pathname, '/auth/login', 'REGISTRATION_REDIRECT_PATH');
  assert.equal(destination.searchParams.get('registration'), 'admin_only', 'REGISTRATION_REDIRECT_REASON');
  for (const [name, path, api] of modules) {
    const page = await request.get(origin+path, {maxRedirects:0});
    checkPrivatePage(page.status(), page.headers().location, origin, path, name);
    const result = await request.get(origin+api, {maxRedirects:0});
    assert.equal(result.status(), 401, name + '_API_NOT_DENIED');
  }
  const access = await request.get(origin+'/api/me/access', {maxRedirects:0});
  assert.equal(access.status(), 401, 'SESSION_ACCESS_NOT_DENIED');
}

module.exports = { modules, checkCriticalAccess, checkPrivatePage };

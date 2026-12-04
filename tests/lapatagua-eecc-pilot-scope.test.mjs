import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../'+path, import.meta.url), 'utf8');
test('one canonical portal and one configured pilot; no parallel login', async () => {
  const page = await read('app/lapatagua/proveedores/page.tsx');
  const legacy = await read('app/portal/subcontratistas/page.tsx');
  const login = await read('app/api/portal/subcontratistas/login/route.ts');
  const sessions = await read('lib/subcontractor-session.ts');
  assert.match(page, /<SubcontractorPortal/);
  assert.match(legacy, /redirect\('\/lapatagua\/proveedores'\)/);
  assert.match(login, /verifyPortalCredential\(password, pilot.digest\)/);
  assert.match(login, /eecc_portal_login_attempt/);
  assert.doesNotMatch(login, /deriveSubcontractorPassword/);
  assert.match(sessions, /parsed.user.eecc_id !== getPortalPilot\(\)\?\.eeccId/);
  assert.match(sessions, /\.eq\('organization_id', LAPATAGUA_ORGANIZATION_ID\)/);
  assert.match(sessions, /\.eq\('id', pilot.eeccId\)/);
  assert.match(sessions, /\.eq\('is_active', true\)/);
  assert.match(sessions, /\.eq\('id', pilot.folderId\)/);
  assert.doesNotMatch(sessions, /async function createPortalCarpeta/);
});
test('internal folder detail and submission require module permission and tenant', async () => {
  for (const path of ['route.ts','submit/route.ts']) {
    const source = await read('app/api/carpeta-arranque/[id]/'+path);
    assert.match(source, /!== LAPATAGUA_ORGANIZATION_ID/);
    assert.match(source, /MODULE_KEYS.LEGAL_EECC/);
    assert.match(source, /MODULE_KEYS.HSE_DOCUMENTACION/);
    assert.match(source, path.startsWith('submit') ? /legal !== 'ED' && hse !== 'ED'/ : /legal === 'SR' && hse === 'SR'/);
  }
});

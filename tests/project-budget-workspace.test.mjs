import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import {validateWorkbookZip} from '../lib/project-control/budget-workbook-zip.ts';

const migration=readFileSync('supabase/migrations/20261218110000_project_control_budget_workspace.sql','utf8');
const route=readFileSync('app/api/project-control/budgets/route.ts','utf8');
const ui=readFileSync('app/dashboard/finanzas/presupuestos/page.tsx','utf8');

function zip(contents,claimedSize=contents.length){
  const name=Buffer.from('xl/workbook.xml'),payload=deflateRawSync(contents);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);
  local.writeUInt32LE(payload.length,18);local.writeUInt32LE(claimedSize,22);local.writeUInt16LE(name.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);
  central.writeUInt32LE(payload.length,20);central.writeUInt32LE(claimedSize,24);central.writeUInt16LE(name.length,28);
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(local.length+name.length+payload.length,16);
  return Buffer.concat([local,name,payload,central,name,end]);
}
test('XLSX expansion preflight accepts consistent archives, rejects malformed or bomb-like archives',()=>{
  assert.doesNotThrow(()=>validateWorkbookZip(zip(Buffer.from('fixture'))));
  assert.throws(()=>validateWorkbookZip(Buffer.from('not a zip')));
  assert.throws(()=>validateWorkbookZip(zip(Buffer.alloc(200000,65),4)));
  assert.throws(()=>validateWorkbookZip(zip(Buffer.from('fixture'),17*1024*1024)));
  assert.throws(()=>validateWorkbookZip(Buffer.concat([zip(Buffer.from('fixture')),Buffer.from([0])])));
});
test('budget route obtains authenticated tenant and checks actual stored file SHA, never trusting approval data',()=>{
  assert.match(route,/requireModuleAccess\(request,MODULE_KEYS.FIN_FINANZAS,write\)/);
  assert.match(route,/getOrganizationContext\(request\)/);
  assert.match(route,/\.eq\('organization_id',context.organizationId\)/);
  assert.match(route,/\.download\(data.storage_path\)/);
  assert.match(route,/digest===data.sha256/);
  assert.match(route,/source!==selected.source_sha256/);
  assert.match(route,/previewWorkbook/);
  assert.match(migration,/pg_advisory_xact_lock/);
  assert.match(migration,/external_approval_confirmed/);
  assert.match(migration,/expected_revision/);
  assert.match(migration,/approval_hash is distinct from p_payload/);
});
test('execution evidence remains partial, never interpreted as official spend or outstanding commitments',()=>{
  assert.match(migration,/'accounting_connected',false,'commitments_connected',false/);
  assert.match(migration,/count\(distinct e.event_id\)/);
  assert.match(ui,/Sin evidencia/);
  assert.match(ui,/no equivalen a devengo, saldo disponible ni compromisos abiertos/);
  assert.doesNotMatch(migration,/insert into public.project_control_budget_versions[\s\S]*values\([^;]*2027,/);
});

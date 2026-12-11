import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const exports = {};
runInNewContext(ts.transpileModule(readFileSync('lib/maintenance/asset-daily-reports.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,{exports,URL});
const {projectAssetDailyReports}=exports;
const source={id:'s1',organization_id:'org',mine:'Peumo',reported_date:'2026-12-10',source_manifest_id:'manifest',source_file:'reporte.xlsx',source_url:'https://mail.google.com/mail/u/0/#all/abc',status:'review_required',is_current:false};
const row={id:'r1',organization_id:'org',source_id:'s1',canonical_asset_id:'asset',evidence_role:'reported',reconciliation_status:'matched',validation_status:'review',raw_status:'OPERATIVO + OBS',meter_value:0,meter_unit:'h',source_sheet:'Reporte',source_row:8};
const project=(sources,rows)=>projectAssetDailyReports('org','asset','2026-09-13','2026-12-11',sources,rows);

test('Equipo 360 projects exact daily report evidence even when source is awaiting review',()=>{
  const result=project([source],[row]);
  assert.equal(result.state,'available');
  assert.equal(result.latestDate,'2026-12-10');
  assert.equal(result.rows[0].review,'review_required');
  assert.equal(result.rows[0].meterValue,0);
  assert.equal(result.rows[0].messageUrl,source.source_url);
  assert.equal(result.rows[0].row,8);
});
test('daily report excludes other tenants, other assets, ambiguous matches, missing rows and rejected evidence',()=>{
  const result=project([source,{...source,id:'foreign',organization_id:'other'}],[
    {...row,id:'r2',organization_id:'other'},{...row,id:'r3',canonical_asset_id:'other'},
    {...row,id:'r4',reconciliation_status:'review_required'},{...row,id:'r5',evidence_role:'expected_missing'},
    {...row,id:'r6',validation_status:'rejected'},{...row,id:'r7',source_id:'foreign'},
  ]);
  assert.equal(result.state,'empty');
  assert.equal(result.total,0);
});
test('daily report never chooses one competing source or same-day asset observation as confirmed state',()=>{
  const version=project([source,{...source,id:'s2'}],[row]);
  assert.equal(version.latestConflict,true);
  assert.equal(version.rows[0].review,'conflict');
  const repeated=project([source],[row,{...row,id:'r2',source_row:9}]);
  assert.equal(repeated.latestConflict,true);
  assert.equal(repeated.total,2);
});
test('daily report requires linked original, actual report date and trusted original mail URL',()=>{
  assert.equal(project([{...source,source_manifest_id:null}],[row]).state,'empty');
  assert.equal(project([{...source,reported_date:'2026-12-12'}],[row]).state,'empty');
  assert.equal(project([{...source,source_url:'https://mail.google.com.evil.test/mail/u/0/#all/abc'}],[row]).rows[0].messageUrl,null);
  assert.equal(project([{...source,status:'archived'}],[row]).state,'empty');
});
test('daily report history is bounded and never presents staging as canonical availability',()=>{
  const route=readFileSync('app/api/maintenance/assets/[id]/operational-360/route.ts','utf8');
  const loader=readFileSync('lib/maintenance/asset-daily-reports.ts','utf8');
  const section=readFileSync('components/maintenance/asset-360/availability-section.tsx','utf8');
  assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.MANT_OPERACIONES\)/);
  assert.match(route,/loadAssetDailyReports\(context, id\)/);
  assert.match(loader,/\.eq\('organization_id',organizationId\)/);
  assert.match(loader,/\.eq\('canonical_asset_id',assetId\)/);
  assert.match(loader,/sourceResult\.count!==sourceResult\.data\?\.length/);
  assert.doesNotMatch(loader,/\.(insert|upsert|update|delete)\(/);
  assert.match(section,/no modifica el estado validado ni el horómetro oficial/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {projectKardexRows,latestCount} from '../lib/bodega/warehouse-kardex.mjs';
test('movement stays attributed to the exact raw warehouse; global balance never becomes local',()=>{
 const rows=[{movement_external_id:'123',warehouse_code:'003',quantity:-8,resulting_stock:-7,movement_date:'2026-02-28'},{movement_external_id:'124',warehouse_code:'002',quantity:1,resulting_stock:-6}];
 assert.throws(()=>projectKardexRows(rows,'003'),/warehouse mismatch/);
 assert.deepEqual(projectKardexRows(rows,'all').map(r=>[r.code,r.quantity,r.reportedProductBalance]),[['003',-8,-7],['002',1,-6]]);
 assert.equal(projectKardexRows([{warehouse_code:null}],'all')[0].code,null);
 assert.throws(()=>projectKardexRows([{warehouse_code:null}],'002'),/warehouse mismatch/);
 assert.equal(projectKardexRows([{warehouse_code:'003',quantity:null}],'003')[0].quantity,null);
});
test('physical zero is evidence; absent, contradictory and malformed counts are not',()=>{
 assert.deepEqual(latestCount([{counted_quantity:0,verified_at:'2026-12-25'}],'verified_at'),{quantity:0,date:'2026-12-25',decision:null});
 assert.equal(latestCount([],'verified_at'),null);
 assert.equal(latestCount([{counted_quantity:null,verified_at:'2026-12-25'}],'verified_at'),null);
 assert.equal(latestCount([{counted_quantity:1,verified_at:'2026-12-25'},{counted_quantity:2,verified_at:'2026-12-25'}],'verified_at'),null);
});
test('Kardex detail scopes organization, product and count warehouse, and labels product balance honestly',()=>{
 const api=readFileSync('app/api/bodega/location-evidence/route.ts','utf8');
 assert.match(api,/\.from\('motil_bodega_kardex_service_v1'\)/); assert.match(api,/synced_at,warehouse_code/);
 assert.match(api,/query=query\.eq\('warehouse_code',warehouse\)/);
 assert.match(api,/\.eq\('warehouse_id',mapped\.data\.id\)/);
 assert.match(api,/result\.data\.length!==Math\.max\(0,Math\.min\(PAGE_SIZE/);
 assert.doesNotMatch(api,/\.(insert|update|upsert|delete|rpc)\(/);
 const ui=readFileSync('app/dashboard/bodega/conciliar/ubicaciones/page.tsx','utf8');
 assert.match(ui,/Saldo general reportado: .*no saldo de esta bodega/);
 assert.match(ui,/Pendiente: no hay conteo físico registrado en esta bodega/);
});

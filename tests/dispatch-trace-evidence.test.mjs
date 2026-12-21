import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dispatchOperationalDate,dispatchTraceEvidence} from '../lib/production/dispatch-trace-evidence.mjs';
const p=(extra={})=>({shipment_date:'2026-10-09',shipment_number:'D-01',normalized_metric_tons:'27.125',source_file:'Libro.xlsx',source_sheet:'Despacho',source_row:12,source_payload:{lot:42},...extra});
test('lot, truck, destination, observed weight and exact origin are distinct',()=>{
  assert.deepEqual(dispatchTraceEvidence(p({vehicle_plate_raw:' AA11AA ',destination:'Receptor'})),{
    date:'2026-10-09',lot:'42',plate:'AA11AA',destination:'Receptor',reportedTons:27.125,sourceReference:'Libro.xlsx / Despacho / fila 12',hasVerifiedGuide:false,hasVerifiedWeighTicket:false,
  });
});
test('missing or invalid evidence is not invented and shipment number is not a guide',()=>{
  const row=dispatchTraceEvidence(p({vehicle_plate_raw:' ',destination:null,normalized_metric_tons:0,source_payload:{lot:0},source_row:null}));
  assert.deepEqual([row.plate,row.destination,row.reportedTons,row.lot,row.sourceReference,row.hasVerifiedGuide,row.hasVerifiedWeighTicket],[null,null,null,null,null,false,false]);
  assert.equal(dispatchTraceEvidence(p({source_payload:[{lot:'x'}],normalized_metric_tons:'1.2 t'})).lot,null);
});
test('calendar dates stay fixed and explicit timestamps use Santiago',()=>{
  assert.equal(dispatchOperationalDate('2026-10-09'),'2026-10-09');
  assert.equal(dispatchOperationalDate('2026-10-09T01:00:00Z'),'2026-10-08');
  assert.equal(dispatchOperationalDate('2026-02-30T12:00:00Z'),null);
  assert.equal(dispatchOperationalDate('2026-10-09T01:00:00'),null);
});
test('existing scoped review uses the evidence read without creating a shipment or proof of delivery',()=>{
  const page=readFileSync(new URL('../app/dashboard/produccion/despachos/revision/[id]/page.tsx',import.meta.url),'utf8');
  const api=readFileSync(new URL('../app/api/actions/shipment-review/[id]/route.ts',import.meta.url),'utf8');
  assert.match(api,/getVisibleScopedRoleTask\(/);
  assert.match(api,/\.eq\('organization_id', context\.organizationId\)\s+\.eq\('id', id\)/);
  assert.doesNotMatch(api,/export async function (POST|PATCH|PUT|DELETE)/);
  assert.match(page,/Patente del camión/);
  assert.match(page,/Guía y comprobante de pesaje no acreditados/);
  assert.match(page,/El peso reportado no acredita un pesaje ni una entrega/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LAUDUS_LINE_PREVIEW_LIMIT,formatLaudusLineQuantity,sourceInvoiceLinePreview} from '../lib/finance/laudus-invoice-lines.mjs';

const entry={description:' Servicios Varios ',quantity:'10000000000000000.0001',unit:'k',unit_price:'200',source_payload:{sensitive:true}};
test('preview preserves decimal quantities and excludes unrequested fields',()=>{
  const preview=sourceInvoiceLinePreview(Array(9).fill(entry),9);
  assert.equal(preview.total,9);
  assert.equal(preview.truncated,false);
  assert.deepEqual(preview.rows[0],{description:'Servicios Varios',quantity:entry.quantity,unit:'k'});
  assert.equal(formatLaudusLineQuantity(entry.quantity,'k'),'10.000.000.000.000.000,0001 k');
  assert.equal(formatLaudusLineQuantity('0.00',null),'0');
  assert.equal(formatLaudusLineQuantity('2e5','k'),'Cantidad no informada');
});
test('empty, partial, and unexpectedly truncated reads remain distinct',()=>{
  assert.deepEqual(sourceInvoiceLinePreview([],0),{total:0,truncated:false,rows:[]});
  assert.equal(sourceInvoiceLinePreview(Array(LAUDUS_LINE_PREVIEW_LIMIT).fill(entry),23).truncated,true);
  assert.throws(()=>sourceInvoiceLinePreview([entry],23),/Cobertura/);
});
test('the read-only endpoint requires Finance, organizational identity, source and exact invoice IDs',()=>{
  const route=readFileSync('app/api/finance/laudus-invoice-lines/route.ts','utf8');
  assert.match(route,/MODULE_KEYS\.FIN_FINANZAS/);
  assert.match(route,/access\.organizationId!==org/);
  assert.match(route,/\.eq\('external_id',invoiceId\)\.maybeSingle\(\)/);
  assert.match(route,/\.eq\('organization_id',org\)\.eq\('source_id',invoice.data.source_id\)\.eq\('invoice_external_id',invoiceId\)/);
  assert.doesNotMatch(route,/unit_price|source_payload|\.(insert|update|delete|upsert)\(|export async function (POST|PATCH|PUT|DELETE)/);
});

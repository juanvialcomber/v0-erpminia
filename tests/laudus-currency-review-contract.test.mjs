import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const route=read('app/api/finance/laudus-currency/route.ts');
const storage=read('lib/finance/laudus-currency-review.ts');
const radar=read('lib/intelligence/read-finance-review-radar.ts');

test('currency confirmation requires the Finance owner, same tenant, exact revision and evidence of original',()=>{
  const post=route.split('export async function POST')[1];
  assert.match(post,/requireModuleAccess\(request,MODULE_KEYS\.FIN_FINANZAS,true\)/);
  assert.match(post,/access\.user\.id!==ctx\.userId\|\|access\.organizationId!==ctx\.organizationId/);
  assert.match(post,/authorizedCargo\(ctx\.userId\)/);
  assert.match(route,/cargoName\?\.trim\(\)\.toLowerCase\(\)==='gerente de finanzas'/);
  assert.match(post,/body\.currency!=='CLP'\|\|body\.checkedOriginal!==true/);
  assert.match(post,/candidate\.version!==body\.version/);
  assert.match(post,/reference\.length<5/);
});

test('a missing supplier name requires documentary RUT; differing Laudus RUT stops confirmation',()=>{
  assert.match(route,/!observed\.supplier_name\?\.trim\(\)/);
  assert.match(route,/documentRut=confirmedSupplierRut\(body\.supplierRut\)/);
  assert.match(route,/sourceRut&&sourceRut!==documentRut/);
  assert.match(storage,/documentRut\?' RUT consignado por Finanzas en el respaldo/);
});

test('currency confirmation appends an isolated record and never edits invoices, supplier, cash or Laudus',()=>{
  const post=route.split('export async function POST')[1];
  assert.match(post,/from\('data_reconciliation_reviews'\)[\s\S]+?ignoreDuplicates:true/);
  assert.doesNotMatch(post,/\.(update|delete|rpc)\(/);
  assert.match(storage,/laudus:documented_invoice_currency:/);
  assert.match(storage,/id,row\.doc_number,row\.supplier_name,row\.issued_date,row\.total_amount,row\.currency/);
  assert.match(radar,/currencyCandidate\(row\)[\s\S]+?!confirmations\.has\(candidate\.key\)/);
  assert.match(radar,/radar=\{\.\.\.baseline,confirmationsUnavailable:true\}/);
});

test('the lookup selects one authorized Laudus ID and refuses duplicates or another ID',()=>{
  const get=route.split('export async function GET')[1].split('export async function POST')[0];
  assert.match(get,/searchParams\.getAll\('invoiceId'\)/);
  assert.match(get,/ids\.length>1/);
  assert.match(get,/\.eq\('organization_id',ctx\.organizationId\)/);
  assert.match(get,/exactId\?base\.eq\('purchase_invoice_external_id',exactId\)\.range\(0,1\)/);
  assert.match(get,/source\.count>1\|\|rows\.some\(row=>row\.purchase_invoice_external_id!==exactId\)/);
  assert.match(get,/!isNonOperationalCurrencyRow\(row\)/);
  assert.match(get,/sourceCurrency:isInvoiceCurrency\(row\.currency\)/);
  assert.doesNotMatch(get,/\.ilike\('doc_number'|\.(insert|update|delete|upsert)\(/);
});

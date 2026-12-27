import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAssetInventoryQuality, readInventoryPages } from '../lib/finance/asset-inventory-quality.mjs';

const asset = (id, fields = {}) => ({
  id, is_active: true, asset_code: id, name: id, location: 'Bodega', cost_center_code: '100',
  acquisition_date: '2026-01-01', acquisition_cost: 50, ...fields,
});
const row = (id, linked, fields = {}) => ({ id, canonical_asset_id: linked, net_book_value: 100, economic_identity_conflict: false, ...fields });

test('financial source rows, active assets, and unique linked book values remain distinct', () => {
  const result = buildAssetInventoryQuality([
    asset('A', { location: ' ', cost_center_code: null, acquisition_date: null, acquisition_cost: null }),
    asset('B'), asset('C'), asset('D'), asset('E', { is_active: false }), asset('F'), asset('G', { acquisition_cost: 0 }),
  ], [
    row(1, 'A'), row(2, 'B'), row(3, 'B'), row(4, 'C', { economic_identity_conflict: true }),
    row(5, 'E'), row(6, 'missing'), row(7, null), row(8, 'F', { net_book_value: null }),
    row(9, 'G', { net_book_value: '0' }),
  ], true);
  assert.deepEqual(result.financial, {sourceRows: 9, linkedRows: 8, unlinkedRows: 1, inactiveRows: 1, danglingRows: 1});
  assert.deepEqual(result.summary, {
    activeAssets: 6, missingLocation: 1, missingCostCenter: 1, missingAcquisitionDate: 1, missingCanonicalCost: 1,
    singleUnflagged: 3, conflicts: 2, noFinancialLink: 1, backedBookValue: 2, rowsToReview: 5,
  });
  const by = Object.fromEntries(result.rows.map((r) => [r.assetId, r]));
  assert.equal(by.A.bookValue, 100);
  assert.ok(by.A.issues.includes('canonical_cost'));
  assert.equal(by.B.bookValue, null);
  assert.equal(by.C.bookValue, null);
  assert.equal(by.D.financeStatus, 'unlinked');
  assert.equal(by.E, undefined);
  assert.equal(by.F.bookValue, null);
  assert.equal(by.G.bookValue, 0);
  assert.ok(!by.G.issues.includes('canonical_cost'));
});

test('missing finance import is not confused with zero links or zero book values', () => {
  const result = buildAssetInventoryQuality([asset('A')], [], false);
  assert.equal(result.financial, null);
  assert.equal(result.rows[0].financeStatus, 'source_unavailable');
  assert.equal(result.rows[0].bookValue, null);
  assert.ok(!result.rows[0].issues.includes('financial_identity'));
  assert.throws(() => buildAssetInventoryQuality([asset('A')], [row(1, 'A')], false), /without a source/);
});

test('duplicate financial or canonical identifiers fail closed', () => {
  assert.throws(() => buildAssetInventoryQuality([asset('A'), asset('A')], [], true), /Duplicate canonical/);
  assert.throws(() => buildAssetInventoryQuality([asset('A')], [row(1,'A'), row(1,'A')], true), /Duplicate financial/);
  assert.throws(() => buildAssetInventoryQuality([asset('A')], [row(1,'A',{economic_identity_conflict:'true'})], true), /Invalid financial conflict flag/);
});

test('pagination covers every row and does not silently accept truncation', async () => {
  const values = Array.from({length: 1251}, (_, id) => ({id}));
  const pages = [];
  assert.deepEqual(await readInventoryPages((start,end) => {
    pages.push([start,end]);
    return {data: values.slice(start,end+1),error:null,count:values.length};
  }), values);
  assert.deepEqual(pages, [[0,499],[500,999],[1000,1499]]);
  assert.deepEqual(await readInventoryPages(() => ({data:[],error:null,count:0})), []);
  await assert.rejects(readInventoryPages(() => ({data:[],error:null,count:501})), /incomplete/i);
  await assert.rejects(readInventoryPages(() => ({data:[],error:null,count:25001})), /incomplete/i);
  await assert.rejects(readInventoryPages(() => ({data:null,error:{},count:null})), /unavailable/i);
  await assert.rejects(readInventoryPages((start) => ({data:values.slice(start,start+500),error:null,count:start ? 1252 : 1251})), /changed/i);
});

test('inventory quality route keeps finance authorization, organization boundaries and selected import', () => {
  const api = readFileSync(new URL('../app/api/finance/asset-register/quality/route.ts', import.meta.url), 'utf8');
  assert.match(api, /requireModuleAccess\(request, MODULE_KEYS\.FIN_FINANZAS\)/);
  assert.match(api, /getOrganizationContext\(request\)/);
  assert.equal((api.match(/\.eq\('organization_id', context\.organizationId\)/g) || []).length, 3);
  assert.match(api, /\.eq\('import_id', source\.id\)/);
  assert.match(api, /economic_identity_conflict:source_payload->economic_identity_conflict/);
  assert.doesNotMatch(api, /\.(insert|update|upsert|delete|rpc)\(/);
  assert.match(api, /private, no-store/);
});

test('existing register exposes the live inventory panel without replacing its financial rows', () => {
  const page = readFileSync(new URL('../app/dashboard/finanzas/activos/registro/page.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../app/dashboard/finanzas/activos/registro/inventory-quality.tsx', import.meta.url), 'utf8');
  assert.match(page, /<InventoryQualityPanel \/>/);
  assert.match(page, /data\.rows\.map/);
  assert.match(panel, /\/api\/finance\/asset-register\/quality/);
  assert.match(panel, /data\.financial \?/);
  assert.match(panel, /row\.bookValue !== null/);
  assert.match(panel, /No mostramos cifras parciales/);
});


test('label preparation checks codes across all identities without claiming physical verification', () => {
 const q = buildAssetInventoryQuality([asset('a',{asset_code:' EQ-1 '}), asset('b',{asset_code:'eq-1',is_active:false}), asset('c',{asset_code:null}), asset('d',{asset_code:'EQ-2'})], [], false);
 assert.deepEqual(q.labelPreparation,{uniqueCodes:1,missingCodes:1,ambiguousCodes:1,physicalVerification:'not_evaluated'});
 assert.equal(q.rows[0].labelStatus,'ambiguous_code');
 assert.equal(q.rows[1].labelStatus,'missing_code');
 assert.equal(q.rows[2].labelStatus,'unique_code');
});
test('book value source requires exact linked nonconflicting amount and complete reference', () => {
 const evidence={source_sheet:'Activos',source_row:7,source_sha256:'a'.repeat(64)};
 const q=buildAssetInventoryQuality([asset('a'),asset('b'),asset('c'),asset('d')],[row(1,'a',{...evidence,net_book_value:0}),row(2,'b',{...evidence,economic_identity_conflict:true}),row(3,'c',{...evidence,source_row:0}),row(4,'d',{...evidence,net_book_value:null})],true);
 assert.deepEqual(q.rows[0].bookValueSource,{sheet:'Activos',row:7,sha256:'a'.repeat(64)});
 assert.equal(q.rows[1].bookValueSource,null); assert.equal(q.rows[2].bookValueSource,null); assert.equal(q.rows[3].bookValueSource,null);
 assert.equal(q.rows[2].bookValue,100);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifyLocationEvidence,warehouseRegistry,negativeStockEvidence,scopedStockReference,warehouseScopedLaudusReference} from '../lib/bodega/location-evidence.mjs';

const cut='2026-01-10';
const authority={authority_state:'laudus_primary',latest_laudus_stock_date:cut};
const warehouse=(code)=>({id:'id-'+code,code,name:'Warehouse '+code,status:'active'});
const master=[warehouse('002'),warehouse('003')];
const legacy={id:'a',sku:'ITEM-A',name:'Material A',quantity:8,snapshot_date:'2025-12-01'};
const link=(stock,count,extra={})=>({canonical_product_id:'a',product_external_id:'ext',unit_of_measure:'u',inventory_eligibility:'eligible',product_reconciliation_status:'matched',laudus_stock:stock,stock_position_count:count,source_date_to:cut,...extra});
const pos=(code,stock,extra={})=>({product_external_id:'ext',warehouse_external_id:code,lot:null,stock,source_date_to:cut,...extra});
const classify=(r,p,w=master,c=[],a=authority)=>classifyLocationEvidence([legacy],r,p,w,c,a)[0];

test('Central retains its own positive reference when a different warehouse is negative',()=>{
 const positions=[pos('002',1.38),pos('003',-7.10)];
 const source=link(-5.72,2);
 const central=warehouseScopedLaudusReference(source,positions,'002',authority);
 assert.deepEqual(central,{quantity:1.38,hasNegativePosition:false});
 assert.deepEqual(scopedStockReference('002',8,-5.72,true,central),{
  effective_quantity:1.38,effective_source:'laudus',stock_reference_scope:'warehouse',stock_blocked:false,reported_reference_quantity:1.38});
 const other=warehouseScopedLaudusReference(source,positions,'003',authority);
 assert.equal(scopedStockReference('003',2,-5.72,true,other).stock_blocked,true);
 assert.equal(scopedStockReference('003',2,-5.72,true,other).effective_quantity,null);
 const total=scopedStockReference(null,8,-5.72,true);
 assert.equal(total.stock_reference_scope,'consolidated');assert.equal(total.effective_quantity,null);assert.equal(total.reported_reference_quantity,-5.72);
 assert.equal(scopedStockReference('002',8,-5.72,true).effective_quantity,8);
 assert.equal(scopedStockReference('002',8,-5.72,true).effective_source,'motil');
 assert.equal(classify([source],positions).status,'negative_position');
});

test('missing, stale, duplicate or incomplete warehouse positions never become zero or consolidated local stock',()=>{
 const source=link(7,2),positions=[pos('002',7),pos('003',0)];
 assert.equal(warehouseScopedLaudusReference(source,positions,'004',authority),null);
 assert.deepEqual(warehouseScopedLaudusReference(source,positions,'003',authority),{quantity:0,hasNegativePosition:false});
 assert.equal(warehouseScopedLaudusReference(source,[pos('002',7)],'002',authority),null);
 assert.equal(warehouseScopedLaudusReference(source,[pos('002',3),pos('002',4)],'002',authority),null);
 assert.equal(warehouseScopedLaudusReference(source,[pos('002',7,{source_date_to:'2026-01-01'}),pos('003',0)],'002',authority),null);
 assert.equal(warehouseScopedLaudusReference(source,[pos('002',6),pos('003',0)],'002',authority),null);
 const lots=[pos('002',10,{lot:'L1'}),pos('002',-3,{lot:'L2'})];
 assert.equal(warehouseScopedLaudusReference(source,lots,'002',authority).hasNegativePosition,true);
 assert.equal(scopedStockReference('002',9,7,true,warehouseScopedLaudusReference(source,lots,'002',authority)).stock_blocked,true);
});

test('single warehouse candidate is reference only and historical zero is not used to infer location',()=>{
 const row=classify([link(7,2)],[pos('002',7),pos('003',0)],master,[
  {canonical_product_id:'a',warehouse_id:'id-003',counted_quantity:2,counted_at:'2026-01-10',decision:'approved_for_opening'},
  {canonical_product_id:'a',warehouse_id:'id-002',counted_quantity:6,counted_at:'2026-01-09',decision:null},
 ]);
 assert.equal(row.status,'single_warehouse');assert.equal(row.legacyQuantity,8);assert.equal(row.sourceQuantity,7);
 assert.equal(row.warehouses[0].code,'002');assert.equal(row.centralCountAvailable,true);
 assert.deepEqual(row.physicalCount,{quantity:6,countedAt:'2026-01-09',decision:'pending'});
 assert.equal(classify([link(7,2)],[pos('002',3),pos('003',4)]).status,'multiple_warehouses');
 assert.equal(classify([link(7,1)],[pos('005',7)]).status,'unmapped_warehouse');
 assert.equal(classify([link(0,1)],[pos('002',0)]).status,'no_positive');
 assert.equal(classify([link(7,1)],[pos('002',7,{source_date_to:'2025-12-01'})]).status,'stale_cut');
 assert.equal(classify([link(7,1),link(7,1,{canonical_product_id:'b'})],[pos('002',7)]).status,'identity_review');
 assert.equal(classify([link(7,2)],[pos('002',7)]).status,'incomplete_positions');
 assert.equal(classify([link(7,1)],[pos('002',8)]).status,'quantity_conflict');
 assert.equal(classify([link(7,1)],[pos('002',7)],master,[],null).status,'source_unavailable');
});

test('warehouse master does not promote unmatched source code or hide local negative due to a positive global net',()=>{
 const registry=warehouseRegistry([{external_id:'002',name:'Central'},{external_id:'003',name:'Mina'},{external_id:'005',name:'Servicios'}],[...master,warehouse('BOD-MANT')]);
 assert.deepEqual(registry.map(w=>[w.code,w.state]),[['002','mapped'],['003','mapped'],['005','unmapped'],['BOD-MANT','motil_only']]);
 const positions=[pos('002',10),pos('003',-2)];
 const negatives=negativeStockEvidence(positions,[{external_id:'ext',canonical_product_id:'a',sku:'TEST',description:'Material',unit_of_measure:'u',inventory_eligibility:'eligible',reconciliation_status:'matched'}],[],registry,positions);
 assert.equal(negatives.length,1);assert.equal(negatives[0].warehouseCode,'003');assert.equal(negatives[0].reportedStock,-2);
 assert.equal(negatives[0].consolidatedStock,8);assert.equal(negatives[0].availabilityBlocked,true);
 assert.equal(negatives[0].latestMovement,null);
});

test('location API is tenant-scoped, read-only and fails closed on incomplete evidence',()=>{
 const api=readFileSync('app/api/bodega/location-evidence/route.ts','utf8');
 assert.match(api,/requireModuleAccess\(request,MODULE_KEYS\.BODEGA_INVENTARIO\)/);
 assert.match(api,/access\.organizationId !== context\.organizationId/);
 assert.match(api,/\.from\('motil_bodega_stock_positions_service_v1'\)/); assert.doesNotMatch(api,/\.schema\('integration'\)/);
 assert.match(api,/\.lt\('stock',0\)/);
 assert.match(api,/count!==result\.data\.length/);
 assert.doesNotMatch(api,/\.(insert|update|upsert|delete|rpc)\(/);
 const intelligence=readFileSync('app/api/inventory/intelligence/route.ts','utf8');
 assert.match(intelligence,/warehouseScopedLaudusReference/);
 assert.doesNotMatch(intelligence,/effective_quantity: laudusIsPrimary && laudus\?\.laudus_stock/);
 assert.match(intelligence,/\.eq\('organization_id',organizationId\)\.in\('product_external_id',batch\)/);
 const page=readFileSync('app/dashboard/bodega/conciliar/ubicaciones/page.tsx','utf8');
 assert.match(page,/Todas · sin compensar negativos/);
 assert.match(page,/Central \(002\) es una bodega/);
});

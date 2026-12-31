import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { parseReading,reviewFlags,qrAssetId,normalizeSearch,sameSubmission,syncTerrainQueue } from '../lib/maintenance/terrain-readings.mjs';

const asset='00000000-0000-4000-8000-000000000001';
const actor='00000000-0000-4000-8000-000000000002';
const reviewer='00000000-0000-4000-8000-000000000003';
const org='00000000-0000-4000-8000-000000000004';
const other='00000000-0000-4000-8000-000000000005';
const id='00000000-0000-4000-8000-000000000006';
const stamp='2026-12-30T13:00:00.000Z';
const now=Date.parse('2026-12-30T14:00:00.000Z');
const base={id,assetId:asset,scope:`${org}:${actor}`,unit:'h',condition:'normal',state:'operative',capturedAt:stamp,value:'123,45',notes:''};
test('valid hours use Chilean decimal without thousands; km and annual stay distinct',()=>{
  assert.equal(parseReading(base,now).value,123.45);
  assert.equal(parseReading({...base,unit:'km',value:'100002'},now).value,100002);
  assert.equal(parseReading({...base,unit:'annual',condition:'not_applicable',value:null},now).value,null);
  for(const value of ['1.234,56','12e3','-1','', '1000000000','0.123']) assert.equal(parseReading({...base,value},now),null);
  assert.equal(parseReading({...base,unit:'annual',condition:'normal'},now),null);
  assert.equal(parseReading({...base,condition:'not_applicable',value:null},now),null);
});
test('anomalous states and conditions require justifications; no values for inaccessible or annual',()=>{
  for(const state of ['observations','reserve','out_of_service']) assert.equal(parseReading({...base,state},now),null);
  assert.equal(parseReading({...base,state:'reserve',notes:'Reserva programada'},now).state,'reserve');
  assert.equal(parseReading({...base,condition:'defective',value:null},now),null);
  assert.equal(parseReading({...base,condition:'defective',value:null,notes:'Averiado'},now).value,null);
  assert.equal(parseReading({...base,condition:'replaced',notes:'Reinicio'},now).value,123.45);
  assert.equal(parseReading({...base,condition:'inaccessible',notes:'No disponible'},now),null);
  assert.equal(parseReading({...base,capturedAt:'2026-12-30T20:00:00.000Z'},now),null);
  assert.equal(parseReading({...base,capturedAt:'2026-02-30T12:00:00.000Z'},now),null);
});
test('reference discrepancy remains review-only; late offline readings and unknown units are preserved',()=>{
  const parsed=parseReading(base,now);
  assert.deepEqual(reviewFlags(parsed,{value:124,recordedAt:stamp,source:'MOTIL'},['h']),['meter_decrease','older_or_same_capture']);
  assert.deepEqual(reviewFlags(parsed,null,[]),['unit_without_reference']);
  assert.deepEqual(reviewFlags(parseReading({...base,unit:'annual',condition:'not_applicable',value:null},now),null,['h']),['annual_with_meter_reference']);
  assert.deepEqual(reviewFlags(parsed,{value:123.45,recordedAt:'2026-12-29T20:00:00.000Z',source:'MOTIL'},['h']),['meter_unchanged']);
});
test('QR admits only a canonical UUID or same-origin equipment ficha',()=>{
  const origin='https://www.motil.app';
  assert.equal(normalizeSearch(' Raíz del Cobre '),'raizdelcobre');
  assert.equal(qrAssetId('MOTIL-ASSET:'+asset,origin),asset);
  assert.equal(qrAssetId(origin+'/dashboard/mantenimiento/equipos/'+asset+'/ficha',origin),asset);
  assert.equal(qrAssetId('https://not-motil.example/dashboard/mantenimiento/equipos/'+asset+'/ficha',origin),null);
  assert.equal(qrAssetId('LP4B:M003',origin),null);
  assert.equal(qrAssetId(origin+'/dashboard/mantenimiento/equipos/'+asset+'/ficha?override=1',origin),null);
});
test('idempotency compares the exact capture, not merely UUID or equipment',()=>{
  const parsed=parseReading(base,now);
  const row={canonical_asset_id:asset,unit:'h',meter_value:'123.45',condition:'normal',operational_state:'operative',notes:'',captured_at:stamp};
  assert.equal(sameSubmission(row,parsed),true);
  for(const change of [{unit:'km'},{value:124},{condition:'replaced'},{notes:'Other'},{capturedAt:'2026-12-30T13:00:01.000Z'}])
    assert.equal(sameSubmission(row,{...parsed,...change}),false);
});
test('migration runs in isolated Postgres; scope, immutable evidence and independent decisions hold', async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create schema canonical; create role anon; create role authenticated; create role service_role;
      create table canonical.assets(id uuid primary key,organization_id uuid not null);
      insert into canonical.assets values ('${asset}','${org}');`);
    const sql=await readFile(new URL('../supabase/migrations/20261230161000_maintenance_terrain_readings.sql',import.meta.url),'utf8');
    await db.exec(sql);
    const insert=(tenant=org,uuid=id)=>`insert into public.maintenance_terrain_readings(id,organization_id,canonical_asset_id,captured_by,captured_at,unit,meter_value,condition,operational_state,notes) values ('${uuid}','${tenant}','${asset}','${actor}','${stamp}','h',123.45,'normal','operative','')`;
    await assert.rejects(db.exec(insert(other)),/TERRAIN_ASSET_SCOPE/);
    await db.exec(insert());
    await assert.rejects(db.exec(insert()),/duplicate key/);
    await assert.rejects(db.exec(`update public.maintenance_terrain_readings set review_state='validated',reviewed_by='${actor}',reviewed_at=now(),review_note='test' where id='${id}'`),/check constraint/);
    await assert.rejects(db.exec(`update public.maintenance_terrain_readings set meter_value=120 where id='${id}'`),/IMMUTABLE_TERRAIN_EVIDENCE/);
    await db.exec(`update public.maintenance_terrain_readings set review_state='validated',reviewed_by='${reviewer}',reviewed_at=now(),review_note='Respaldado' where id='${id}'`);
    await assert.rejects(db.exec(`update public.maintenance_terrain_readings set review_note='changed' where id='${id}'`),/IMMUTABLE_TERRAIN_EVIDENCE/);
    const {rows}=await db.query(`select review_state, meter_value, (select relrowsecurity from pg_class where oid='public.maintenance_terrain_readings'::regclass) as rls, has_table_privilege('anon','public.maintenance_terrain_readings','SELECT') as anon_read from public.maintenance_terrain_readings`);
    assert.equal(rows[0].review_state,'validated');assert.equal(Number(rows[0].meter_value),123.45);assert.equal(rows[0].rls,true);assert.equal(rows[0].anon_read,false);
  }finally{await db.close();}
});
test('production ingress retains no canonical write, uses scoped actor and exact narrow guard',async()=>{
  const source=await readFile(new URL('../app/api/maintenance/terrain-readings/route.ts',import.meta.url),'utf8');
  const guard=await readFile(new URL('../lib/api/organization-context.ts',import.meta.url),'utf8');
  const ui=await readFile(new URL('../components/maintenance/terrain-readings-panel.tsx',import.meta.url),'utf8');
  assert.match(source,/requireModuleAccess\(request,MODULE_KEYS\.MANT_OPERACIONES,write\)/);
  assert.match(source,/input.scope!==identityScope\(c\)/);
  assert.match(source,/row.data.captured_by===c.userId/);
  assert.match(source,/canonicalUpdated:false/);
  assert.doesNotMatch(source,/from\('asset_runtime_readings'\)\s*\.(?:insert|update|upsert)/);
  assert.match(guard,/path === '\/api\/maintenance\/terrain-readings'/);
  assert.match(ui,/await putPending\(input\)/);
  assert.match(ui,/syncTerrainQueue\(items,scope/);
  assert.match(ui,/remove:removeAcknowledged/);
});

test('transport only retires an exact acknowledged capture; failure and offline preserve the queue', async()=>{
 const removed=[];let count=0;
 const second={...base,id:'00000000-0000-4000-8000-000000000007'};
 const options={isCurrent:()=>true,send:async item=>{count++;return count===1?{ok:false,status:503}:{ok:true,status:200,receipt:{id:item.id,canonical_asset_id:item.assetId}};},remove:async(scope,id)=>removed.push([scope,id])};
 assert.deepEqual(await syncTerrainQueue([base,second],base.scope,options),{count:0,blocked:1});
 assert.deepEqual(removed,[]);
 assert.deepEqual(await syncTerrainQueue([base,second],base.scope,{...options,isCurrent:()=>false}),{count:0,blocked:0});
 assert.deepEqual(await syncTerrainQueue([base,second],base.scope,options),{count:2,blocked:0});
 assert.deepEqual(removed,[[base.scope,base.id],[base.scope,second.id]]);
 assert.deepEqual(await syncTerrainQueue([base],other+':'+actor,options),{count:0,blocked:0});
 const mismatch=await syncTerrainQueue([base],base.scope,{...options,send:async()=>({ok:true,status:200,receipt:{id:base.id,canonical_asset_id:other}})});
 assert.deepEqual(mismatch,{count:0,blocked:1});
 assert.equal(removed.length,2);
});

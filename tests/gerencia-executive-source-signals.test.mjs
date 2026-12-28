import test from 'node:test';
import assert from 'node:assert/strict';
import {mineTripPlans,dispatchSignals,equipmentReports} from '../lib/gerencia/executive-source-signals.mjs';
import {environmentalWatch} from '../lib/gerencia/executive-focus.mjs';
const now=Date.parse('2026-09-14T14:00:00Z'), today='2026-09-14';
const msg=(body,occurred_at='2026-09-14T12:00:00Z')=>({body,occurred_at,sender_name:'private'});
test('planned trips are counted only in the current planning block; unlabelled mine is not assigned',()=>{
 const current=msg('Buen día desde mina Peumo\nViajes a planta jueves 10/09/2026: 7 viajes.\n\nEstado de los equipos\noperativo\n\nViajes para hoy:\nsector A: 3 viajes\nsector B: 2 viajes');
 const unnamed=msg('Viajes para hoy:\n\n1 viaje sector X\n\n2 viajes sector Y\nREPORTE DE EQUIPOS\ntexto privado','2026-09-14T13:00:00Z');
 const r=mineTripPlans([current,unnamed,msg('Viajes para hoy:\n8 viajes','2026-09-13T12:00:00Z')],now);
 assert.deepEqual(r.map(x=>[x.mine,x.trips]),[[null,3],['Peumo',5]]);
 assert.doesNotMatch(JSON.stringify(r),/privad|private|sector/);
 assert.deepEqual(mineTripPlans([msg('Viajes a planta 4 viajes realizados')],now),[]);
});
test('dispatch request is not shipped quantity or a certification of unresolved status',()=>{
 const r=dispatchSignals([msg('Se solicitaron 3 camiones el día lunes','2026-09-12T12:00:00Z'),msg('Favor publicar humedad y leyes de los despachos del viernes 11'),msg('9 camiones solicitados para el jueves','2026-09-15T12:00:00Z')],now);
 assert.deepEqual(r.trucks,{count:3,date:today,reportedAt:'2026-09-12T12:00:00Z'});
 assert.equal(r.qualityRequest.reference,'viernes 11');
 assert.deepEqual(dispatchSignals([msg('Se solicitaron 4 camiones el dia martes','2026-09-12T12:00:00Z')],now),{trucks:null,qualityRequest:null});
});
const manifest=(id,ts,cutoff='2026-09-10')=>({id,source_cutoff_date:cutoff,source_sha256:id.repeat(64),email_sent_at:ts,download_state:'downloaded',ingest_state:'staged',source_profile:{meter_rows:1}});
const row=(m,name,status,mine='Peumo')=>({source_manifest_id:m.id,source_file_sha256:m.source_sha256,mine_name:mine,report_date:m.source_cutoff_date,asset_name_raw:name,reported_equipment_status:status,evidence_status:'email_workbook_no_meter_photo'});
test('latest source per mine respects corrected revision, preserves date, counts not KPI',()=>{
 const a=manifest('a','2026-09-12T10:00:00Z'), b=manifest('b','2026-09-12T11:00:00Z'), c=manifest('c','2026-09-13T12:00:00Z','2026-09-15');
 b.source_profile.meter_rows=4;
 const r=equipmentReports([a,b,c],[row(a,'Old','FUERA DE SERVICIO'),row(b,'Private 1','OPERATIVO + OBS'),row(b,'Private 2','OPERATIVO'),row(b,'Private 3','FUERA DE SERVICIO'),row(b,'Private 4','STANDBY'),row(c,'Future','OPERATIVO')],today).find(x=>x.mine==='Peumo');
 assert.equal(r.date,'2026-09-10');assert.equal(r.total,4);assert.equal(r.operational,1);assert.equal(r.observation,1);assert.equal(r.out,1);assert.equal(r.standby,1);assert.equal(r.versions,2);
 assert.doesNotMatch(JSON.stringify(r),/Private|Old|Future|source_sha|availability/);
 const mismatch=equipmentReports([b],[{...row(b,'bad','OPERATIVO'),source_file_sha256:a.source_sha256}],today).find(x=>x.mine==='Peumo');
 assert.equal(mismatch.status,'missing');
 b.source_profile.meter_rows=2;
 const dup=equipmentReports([b],[row(b,'Duplicated','OPERATIVO'),row(b,'Duplicated','FUERA DE SERVICIO')],today).find(x=>x.mine==='Peumo');
 assert.equal(dup.status,'ambiguous');
});
test('joint pool report identifies both conditions, not a request to lower water',()=>{
 const r=environmentalWatch([msg('Se puede bajar el nivel de piscina n 2 un poco más?','2026-09-14T13:00:00Z'),msg('estado de las piscinas n 1 y n 2 limpias y nivel de agua bajo')],now);
 for(const key of ['plant1','plant2'])assert.deepEqual([r.items.find(x=>x.key===key).state,r.items.find(x=>x.key===key).reportedAt],['clean_low','2026-09-14T12:00:00Z']);
});

test('reports safety observations without presenting operating clearance',()=>{
 const m=manifest('d','2026-09-12T10:00:00Z');m.source_profile.meter_rows=2;
 const r=equipmentReports([m],[{...row(m,'One','OPERATIVO + OBS','San Pedro'),reported_issue:'sin sistema hobre muerto'},{...row(m,'Two','OPERATIVO','San Pedro'),reported_issue:'Fisura y fuga en estanque de combustible'}],today).find(x=>x.mine==='San Pedro');
 assert.deepEqual(r.risks,['Falta sistema hombre muerto','Fuga de combustible reportada']);
});

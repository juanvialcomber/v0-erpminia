import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {buildGanttOperationalSnapshot} from '../lib/gerencia/gantt-operational-snapshot.mjs';
import {canReadOrganizationGantt,ganttFollowupRequest,ganttFollowupHref,filterManagementFollowupItems,projectGeneralManagementFollowup} from '../lib/gerencia/general-management-followup.mjs';

const day='2026-12-18',stamp=(d)=>d+'T15:00:00Z';
const task=(id,code,due,status)=>({id,title:'Compromiso '+id,source_reference:'gantt-review:'+code+':2026-12-01',due_date:due,status,priority:'high',created_at:stamp('2026-12-01'),assignee_profile_id:'owner',assignee:'Responsable QA'});
const evt=(id,commitment_id,d,status,previous_status)=>({id,commitment_id,created_at:stamp(d),status,previous_status,actor_profile_id:'owner',resolution_note:status==='done'?'Resultado informado':null});
const tasks=[task('a','materials-purchase','2026-12-16','blocked'),task('b','materials-purchase',null,'open'),task('c','contract-file','2026-12-19','done'),task('d','ot-overdue','2026-12-22','in_progress')];
const events=[evt(1,'a','2026-12-01','open',null),evt(2,'a','2026-12-16','blocked','open'),evt(3,'b','2026-12-01','open',null),evt(4,'c','2026-12-01','open',null),evt(5,'c','2026-12-17','done','open'),evt(6,'d','2026-12-01','open',null),evt(7,'d','2026-12-18','in_progress','open')];
const fromSnapshot=(verificationAvailable=true)=>buildGanttOperationalSnapshot({tasks,events,receipts:[],schedule:[],day,reviewer:'reviewer',verificationAvailable});
const who={ready:true,isAdmin:true,role:'admin',userId:'me',organizationId:'org'};

test('uses the reconciled Gantt snapshot, keeps overlapping signals separate and never implies full operation coverage',()=>{
  const d=projectGeneralManagementFollowup(fromSnapshot());
  assert.equal(d.day,day);
  assert.equal(d.areas.length,5);
  const [warehouse]=d.areas;
  assert.equal(warehouse.key,'bodega');
  assert.equal(warehouse.active,2);
  assert.equal(warehouse.overdue,1);
  assert.equal(warehouse.blocked,1);
  assert.equal(warehouse.signal,'overdue');
  assert.deepEqual(warehouse.focus,{title:'Compromiso a',assignee:'Responsable QA'});
  assert.equal(d.areas.find(x=>x.key==='legal').signal,'closures');
  assert.equal(d.areas.find(x=>x.key==='legal').pendingClosure,1);
  assert.equal(d.areas.find(x=>x.key==='hse').registered,0);
  assert.equal(d.areas.find(x=>x.key==='hse').signal,null);
  assert.equal(d.areas.find(x=>x.key==='mantenimiento').signal,'active');
  const missing=projectGeneralManagementFollowup(fromSnapshot(false));
  assert.equal(missing.areas.find(x=>x.key==='legal').pendingClosure,null);
  assert.equal(missing.areas.find(x=>x.key==='legal').signal,null);
});
test('incomplete totals or unmatched details cannot turn into verified zero',()=>{
  const s=fromSnapshot();
  assert.throws(()=>projectGeneralManagementFollowup({...s,day:'not-a-day'}));
  assert.throws(()=>projectGeneralManagementFollowup({...s,queue:[]}));
  assert.throws(()=>projectGeneralManagementFollowup({...s,modules:s.modules.slice(1)}));
  assert.throws(()=>projectGeneralManagementFollowup({...s,correctivePriority:[]}));
});
test('area link signals round-trip exactly and only filter the destination section',()=>{
  const href=ganttFollowupHref('bodega','overdue'),url=new URL(href,'https://example.com');
  assert.equal(url.hash,'#gantt-overdue-detail');
  const request=ganttFollowupRequest(url.searchParams);
  assert.deepEqual(request,{area:'bodega',signal:'overdue'});
  for(const invalid of ['?seguimientoArea=bodega','?seguimientoArea=bodega&seguimientoEstado=other','?seguimientoArea=bodega&seguimientoArea=hse&seguimientoEstado=overdue','?seguimientoArea=__proto__&seguimientoEstado=active'])
    assert.equal(ganttFollowupRequest(new URLSearchParams(invalid)),null);
  const entries=[{module:'bodega',status:'blocked',receipt:null},{module:'bodega',status:'open',receipt:'checked'},{module:'hse',status:'blocked',receipt:null}];
  assert.deepEqual(filterManagementFollowupItems(entries,request,'overdue'),entries.slice(0,2));
  assert.equal(filterManagementFollowupItems(entries,request,'active'),entries);
  assert.deepEqual(filterManagementFollowupItems(entries,{area:'bodega',signal:'blocked'},'active'),[entries[0]]);
  assert.deepEqual(filterManagementFollowupItems(entries,{area:'bodega',signal:'closures'},'closures'),[entries[0]]);
});
test('the overview retains the existing reviewer gate and only requests after opening',()=>{
  assert.equal(canReadOrganizationGantt(who),true);
  assert.equal(canReadOrganizationGantt({...who,role:'superadmin'}),true);
  for(const delta of [{role:'viewer'},{role:'super_admin'},{ready:false},{isAdmin:false},{organizationId:null}])
    assert.equal(canReadOrganizationGantt({...who,...delta}),false);
  const component=readFileSync('components/dashboard/general-management-followup.tsx','utf8');
  const route=readFileSync('app/api/gerencia/gantt-performance/route.ts','utf8');
  assert.match(component,/canRead&&open&&session\?/);
  assert.match(component,/source\.data\?\.day===day/);
  assert.ok(route.indexOf('if(!isGanttReviewer(ctx.role))')<route.indexOf('const scope=request.nextUrl.searchParams'));
  assert.match(route,/scope\[0\]===followupScope\?projectGeneralManagementFollowup\(snapshot\):snapshot/);
  assert.match(route,/\.eq\('organization_id',org\)/);
});

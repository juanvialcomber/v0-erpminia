import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { currentClosureSnapshot } from '../lib/maintenance/closure-cost-cycle.mjs';
import { parseTechnicalCloseAction, technicalCloseState, verifiedDurationSeconds, RECONCILIATION_EVENTS } from '../lib/maintenance/technical-close-reconciliation.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const uuid='11111111-1111-4111-8111-111111111111';
const reading='22222222-2222-4222-8222-222222222222';
const actor='33333333-3333-4333-8333-333333333333';
const close={id:10,event_at:'2026-12-28T12:00:00Z',actor_id:actor,payload:{technical_close:true,previous_closure_sequence:2}};
const previous={id:3,event_at:'2026-12-26T12:00:00Z'};
const pending={id:8,event_type:'timer_terminate',payload:{requires_time_review:true,unverified_start:'2026-12-27T10:00:00Z',unverified_end:'2026-12-28T12:00:00Z'}};
const event=(event_type,id,input,result,closeId='10')=>({id,event_type,actor_id:'reviewer',payload:{close_event_id:closeId,input,result}});
const attach=event('technical_close_meter_attached',11,{reading_id:reading},{reading_id:reading,meter_hours:1800,recorded_at:'2026-12-28T11:00:00Z'});
const validate=event('technical_close_meter_validated',12,{attachment_event_id:'11'},{reading_id:reading,meter_hours:1800,schedule_id:'schedule',next_due_meter:2050});
const time=event('technical_close_time_resolved',13,{timer_event_id:'8'},{resolution:'verified',verified_seconds:3600});
const cost=event('technical_close_cost_finalized',14,{},{closure_sequence:3,total_cost:123});
const body=(action,payload)=>({requestId:uuid,closeEventId:'10',action,payload});
test('reconciliation parser rejects invalid records and only accepts supported actions',()=>{
 assert.equal(parseTechnicalCloseAction(body('reopen',{})),null);
 assert.equal(parseTechnicalCloseAction(body('attach_meter',{reading_id:'fake',evidence_note:'prueba'})),null);
 assert.equal(parseTechnicalCloseAction(body('resolve_time',{timer_event_id:'8',resolution:'verified',verified_seconds:-1,evidence_note:'prueba'})),null);
 assert.equal(parseTechnicalCloseAction(body('finalize_cost',{evidence_note:''})),null);
 assert.deepEqual(parseTechnicalCloseAction(body('assign_cost_center',{cost_center_id:reading,evidence_note:' Taller central ',extra:1})).payload,{cost_center_id:reading,evidence_note:'Taller central'});
 assert.equal(parseTechnicalCloseAction(body('assign_cost_center',{cost_center_id:'bad',evidence_note:'Taller central'})),null);
 assert.equal(parseTechnicalCloseAction(body('mark_meter_unavailable',{evidence_note:'Horómetro roto sin lectura'})).action,'mark_meter_unavailable');
 assert.deepEqual(parseTechnicalCloseAction(body('attach_meter',{reading_id:reading,evidence_note:' respaldo ',new_meter_value:999})).payload,{reading_id:reading,evidence_note:'respaldo'});
 assert.equal(parseTechnicalCloseAction(body('resolve_time',{timer_event_id:'8',resolution:'exclude',evidence_note:'Sin evidencia'})).payload.verified_seconds,undefined);
 assert.equal(verifiedDurationSeconds('01:05:12'),3912);
 assert.equal(verifiedDurationSeconds('00:60:00'),null);
 assert.equal(verifiedDurationSeconds('00:00:00'),null);
});
test('exact technical cycle ignores stale events and prior snapshots; uncertain durations stay separate',()=>{
 const old=event('technical_close_time_resolved',7,{timer_event_id:'8'},{resolution:'verified',verified_seconds:42},'2');
 const state=technicalCloseState(close,previous,[{...pending,id:2},pending,old,attach],{pendingSchedule:true});
 assert.equal(state.timeSegments.length,1);
 assert.equal(state.timeSegments[0].observedSeconds,26*3600);
 assert.equal(state.timeSegments[0].decision,null);
 assert.equal(state.attachment.readingId,reading);
 assert.equal(state.meterValidated,false);
 const unav=technicalCloseState(close,previous,[event('technical_close_meter_unavailable',12,{evidence_note:'sin pantalla'},{unavailable_reason:'sin pantalla'})],{});
 assert.equal(unav.meterUnavailable,true); assert.equal(unav.meterValidated,false);
 assert.equal(state.costFinalized,null);
 const done=technicalCloseState(close,previous,[pending,attach,validate,time,cost],{pendingSchedule:false});
 assert.equal(done.meterValidated,true);
 assert.equal(done.timeSegments[0].decision.verified_seconds,3600);
 assert.equal(done.costFinalized.closure_sequence,3);
 assert.equal(technicalCloseState({...close,payload:{technical_close:false}},previous,[]),null);
});
function compile(path,mocks,globals={}){
 const exports={};
 const source=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(source,{exports,require:id=>mocks[id]??{},...globals});
 return exports;
}
function routeFixture({assigned=true,reviewer=false,capability=true,scope=true,env='production',receipt=true}={}){
 const calls=[];
 const db={from:(table)=>({select(){return this},eq(){return this},limit(){return this},then(resolve){const rows=table==='user_roles'?(reviewer?[{user_id:actor,role:'jefe_mantencion'}]:[]):(reviewer?[{id:'reviewer'}]:[]);return Promise.resolve({data:rows,error:null}).then(resolve);},maybeSingle:async()=>({data:reviewer?{full_name:'Ariel López',id:'reviewer'}:null})}),rpc:async(name,args)=>{
  calls.push([name,args]);
  if(name==='motil_technical_close_reconciliation_ready_v1')return {data:capability,error:null};
  return {data:receipt?{ok:true,close_event_id:'10'}:{ok:true,close_event_id:'7'},error:null};
 }};
 const {POST}=compile('app/api/maintenance/work-orders/[id]/reconciliation/route.ts',{
  'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200})}},
  '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,userId:actor,organizationId:'tenant',supabase:db})},
  '@/lib/maintenance/work-order-execution-access':{requireAssignedMaintenanceExecution:async()=>({ok:assigned})},
  '@/lib/maintenance/work-order-scope':{requireOperationalMaintenanceWorkOrder:async()=>scope?{ok:true}:{ok:false,status:409,error:'historical'}},
  '@/lib/maintenance/atomic-close-api.mjs':{atomicClosePreviewAllowed:()=>false},
  '@/lib/maintenance/technical-close-reconciliation.mjs':{parseTechnicalCloseAction,technicalCloseState,RECONCILIATION_EVENTS},
 },{process:{env:{VERCEL_ENV:env}}});
 return {calls,post:payload=>POST({json:async()=>payload},{params:Promise.resolve({id:uuid})})};
}
test('real POST permits assignment-only attachment, requires named reviewer for all adjudications and calls exact transactional RPC',async()=>{
 const mech=routeFixture();
 const attachBody=body('attach_meter',{reading_id:reading,evidence_note:'registro original'});
 assert.equal((await mech.post(attachBody)).status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(mech.calls.at(-1))),['motil_reconcile_technical_close_v1',{
  p_organization_id:'tenant',p_work_order_id:uuid,p_actor_id:actor,p_close_event_id:'10',p_request_id:uuid,p_action:'attach_meter',p_payload:attachBody.payload}]);
 for(const a of [body('validate_meter',{attachment_event_id:'11'}),body('resolve_time',{timer_event_id:'8',resolution:'exclude',evidence_note:'Sin evidencia'}),body('finalize_cost',{evidence_note:'Costos revisados'}),body('assign_cost_center',{cost_center_id:reading,evidence_note:'Centro taller MOTIL'}),body('mark_meter_unavailable',{evidence_note:'Horómetro sin lectura posible'})])assert.equal((await mech.post(a)).status,403);
 assert.equal(mech.calls.length,2);
 const reviewer=routeFixture({assigned:false,reviewer:true});
 assert.equal((await reviewer.post(body('validate_meter',{attachment_event_id:'11'}))).status,200);
 assert.equal((await reviewer.post(body('assign_cost_center',{cost_center_id:reading,evidence_note:'Centro taller MOTIL'}))).status,200);
 assert.equal((await reviewer.post(body('mark_meter_unavailable',{evidence_note:'Horómetro sin lectura posible'}))).status,200);
 for(const [flags,status] of [[{assigned:false},403],[{capability:false},503],[{scope:false},409],[{env:'preview'},503],[{receipt:false},503]]){
  const f=routeFixture(flags);assert.equal((await f.post(attachBody)).status,status);
  if(!flags.receipt&&flags.receipt!==undefined)continue;
  assert.ok(!f.calls.some(([name])=>name==='motil_reconcile_technical_close_v1'));
 }
});
const jsx=(type,props)=>({type,props});
function flatten(tree){const nodes=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(n?.props){nodes.push(n);walk(n.props.children)}}walk(tree);return nodes}
function text(n){return Array.isArray(n)?n.map(text).join(''):n?.props?text(n.props.children):typeof n==='string'||typeof n==='number'?String(n):''}
const findButton=(tree,label)=>flatten(tree).find(n=>n.type==='Button'&&text(n)===label);
function render(data,{initial=[],requests=[],reply=true}={}){
 let i=0;
 const refs=[];
 const {TechnicalCloseReconciliation}=compile('components/maintenance/technical-close-reconciliation.tsx',{
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  react:{useRef:v=>{const x={current:v};refs.push(x);return x},useState:v=>[i<initial.length?initial[i++]:v,()=>{}]},
  'next/link':{__esModule:true,default:'Link'},
  swr:{__esModule:true,useSWRConfig:()=>({mutate:async()=>{}}),default:()=>({data,mutate:async()=>{},isLoading:false})},
  '@/components/ui/badge':{Badge:'Badge'},'@/components/ui/button':{Button:'Button'},'@/components/ui/card':{Card:'Card',CardHeader:'CardHeader',CardContent:'CardContent',CardTitle:'CardTitle'},
  '@/lib/maintenance/technical-close-reconciliation.mjs':{verifiedDurationSeconds},
 },{fetch:async(url,opts)=>{requests.push([url,JSON.parse(opts.body)]);return {ok:reply,json:async()=>reply?{receipt:{close_event_id:'10'}}:{error:'fixture failure'}}},window:{crypto:{randomUUID:()=>uuid}}});
 return TechnicalCloseReconciliation({workOrderId:'fixture'});
}
test('actual closed-OT component exposes evidence only to mechanic and independent review actions separately',async()=>{
 const state=technicalCloseState(close,previous,[pending],{pendingSchedule:true});
 const requests=[];
 const fixture={eligible:true,available:true,state,canAttach:true,canReview:false,hasAsset:true,meterCandidates:[{id:reading,meter_hours:1800,recorded_at:'2026-12-28T11:00:00Z',source_type:'manual'}]};
 let view=render(fixture,{initial:[reading,'registro fotográfico',{},'',false,'',false],requests});
 assert.match(text(view),/sin reabrir la orden ni el cronómetro/);
 assert.ok(!findButton(view,'Validar lectura y pauta'));
 assert.ok(!findButton(view,'Consolidar costo del ciclo'));
 const btn=findButton(view,'Adjuntar lectura para revisión');assert.equal(btn.props.disabled,false);btn.props.onClick();
 await new Promise(r=>setImmediate(r));
 assert.equal(requests[0][0],'/api/maintenance/work-orders/fixture/reconciliation');
 assert.equal(requests[0][1].action,'attach_meter');
 assert.equal(requests[0][1].payload.reading_id,reading);
 const staged=technicalCloseState(close,previous,[pending,attach],{pendingSchedule:true});
 view=render({...fixture,state:staged,canReview:true,canValidate:true,cost:{total_cost:125}});
 assert.ok(findButton(view,'Validar lectura y pauta'));
 assert.equal(findButton(view,'Consolidar costo del ciclo').props.disabled,true);
 const reviewed=technicalCloseState(close,previous,[pending,attach,validate,time],{pendingSchedule:false});
 view=render({...fixture,state:reviewed,canReview:true,canValidate:true,cost:{total_cost:125}},{initial:['','',{},'costos revisados',false,'',false],requests});
 assert.equal(findButton(view,'Consolidar costo del ciclo').props.disabled,false);
 findButton(view,'Consolidar costo del ciclo').props.onClick();await new Promise(r=>setImmediate(r));
 assert.equal(requests.at(-1)[1].action,'finalize_cost');
 assert.ok(!requests.some(([url])=>url.includes('/timer')||url.includes('/close')));
 assert.equal(render({eligible:false}),null);
});

test('real GET only returns same-asset in-cycle readings and approved state; unassigned denied before any data query',async()=>{
 const records={
  people:[{id:'reviewer',full_name:'Ariel López',organization_id:'tenant',profile_id:actor,employment_status:'active'}],
  user_roles:[{organization_id:'tenant',user_id:actor,role:'jefe_mantencion'}],
  cost_centers:[{id:'center',organization_id:'tenant',code:'CC1',name:'Taller'}],
  maintenance_work_orders:[{id:uuid,organization_id:'tenant',status:'completed',canonical_asset_id:'equipment',cost_center_id:'center',closed_at:'2026-12-28T12:00:00Z',closed_by:'different',created_at:'2026-12-20T12:00:00Z',start_date:'2026-12-25',work_type:'corrective'}],
  work_order_events:[{...close,event_type:'work_order_closed',organization_id:'tenant',work_order_id:uuid},{...previous,event_type:'work_order_closed',organization_id:'tenant',work_order_id:uuid},{...pending,organization_id:'tenant',work_order_id:uuid},{...attach,organization_id:'tenant',work_order_id:uuid},{...attach,id:99,work_order_id:'other',organization_id:'tenant'}],
  preventive_maintenance_schedules:[{id:'schedule',organization_id:'tenant',generated_work_order_id:uuid,enabled:true,frequency_hours:250}],
  work_order_runtime_evidence:[],
  work_order_final_cost_v1:[{organization_id:'tenant',work_order_id:uuid,total_cost:123}],
  work_order_standard_plan_execution_v1:[],
  asset_runtime_readings:[
    {id:reading,organization_id:'tenant',canonical_asset_id:'equipment',meter_hours:1800,recorded_at:'2026-12-28T11:00:00Z',source_type:'manual'},
    {id:'prior-reading',organization_id:'tenant',canonical_asset_id:'equipment',meter_hours:1700,recorded_at:'2026-12-25T00:00:00Z'},
    {id:'after-close',organization_id:'tenant',canonical_asset_id:'equipment',meter_hours:1900,recorded_at:'2026-12-29T12:00:00Z'},
    {id:'other-equipment',organization_id:'tenant',canonical_asset_id:'other',meter_hours:2000,recorded_at:'2026-12-28T11:00:00Z'},
    {id:'other-tenant',organization_id:'other',canonical_asset_id:'equipment',meter_hours:999,recorded_at:'2026-12-28T11:00:00Z'},
  ],
 };
 const calls=[];
 function db(reviewer,capability=true){
  return {rpc:async(name)=>{assert.equal(name,'motil_technical_close_reconciliation_ready_v1');return {data:capability,error:null};},from(table){
   calls.push(table);let rows=((table==='people'||table==='user_roles')&&!reviewer?[]:[...(records[table]||[])]),limit=Infinity;
   return {select(){return this},eq(k,v){rows=rows.filter(r=>r[k]===v);return this},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return this},
    gt(k,v){rows=rows.filter(r=>typeof r[k]==='number'?r[k]>Number(v):r[k]>v);return this},
    gte(k,v){rows=rows.filter(r=>r[k]>=v);return this},lte(k,v){rows=rows.filter(r=>r[k]<=v);return this},
    order(k,o){rows.sort((a,b)=>(a[k]<b[k]?-1:a[k]>b[k]?1:0)*(o.ascending?1:-1));return this},
    limit(n){limit=n;return this},maybeSingle:async()=>({data:rows[0]||null,error:null}),then(resolve){return Promise.resolve({data:rows.slice(0,limit),error:null}).then(resolve)}};
  }};
 }
 const run=async(assigned,reviewer,capability=true)=>{
  const {GET}=compile('app/api/maintenance/work-orders/[id]/reconciliation/route.ts',{
   'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200})}},
   '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,userId:actor,organizationId:'tenant',supabase:db(reviewer,capability)})},
   '@/lib/maintenance/work-order-execution-access':{requireAssignedMaintenanceExecution:async()=>({ok:assigned})},
   '@/lib/maintenance/work-order-scope':{requireOperationalMaintenanceWorkOrder:async()=>({ok:true})},
   '@/lib/maintenance/technical-close-reconciliation.mjs':{parseTechnicalCloseAction,technicalCloseState,RECONCILIATION_EVENTS},
  });
  return GET({}, {params:Promise.resolve({id:uuid})});
 };
 assert.equal((await run(false,false)).status,403);
 assert.deepEqual(calls,['people','user_roles']);
 const readOnly=await run(true,false);
 assert.equal(readOnly.status,200);
 assert.equal(readOnly.body.state.closeEventId,'10');
 assert.deepEqual(Array.from(readOnly.body.meterCandidates,x=>x.id),[reading]);
 assert.equal(readOnly.body.canReview,false);
 assert.equal(readOnly.body.cost,null);
 assert.equal(readOnly.body.state.closedBy,undefined);
 assert.equal(readOnly.body.state.attachment.actorId,undefined);
 assert.ok(!calls.includes('work_order_final_cost_v1'));
 const rev=await run(false,true);
 assert.equal(rev.body.canReview,true);
 assert.equal(rev.body.cost.total_cost,123);
 const noMigration=await run(true,false,false);
 assert.equal(noMigration.body.available,false);
});

test('real final-cost GET hides live or mismatched cost when technical closure has no exact reconciled receipt',async()=>{
 const finalSnapshot={id:'snapshot',closure_sequence:3,total_cost:123,external_cost_basis:'none'};
 const exact={payload:{close_event_id:'10',result:{snapshot_id:'snapshot',closure_sequence:3}}};
 const run=async({snap=finalSnapshot,receipt=exact,technical=true}={})=>{
  const eventRows=technical?[close]:[{...close,payload:{technical_close:false}}];
  const {GET}=compile('app/api/maintenance/work-orders/[id]/final-cost/route.ts',{
   'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200})}},
   '@/lib/api/module-access':{MODULE_KEYS:{MANT_OPERACIONES:'maintenance'},requireModuleAccess:async()=>({authorized:true})},
   '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,organizationId:'tenant',supabase:{from(table){
     let data=table==='work_order_final_cost_v1'?[{status:'completed',total_cost:999}]:table==='work_order_closure_cost_snapshots'?[snap]:eventRows;
     return {select(){return this},eq(k,v){if(k==='event_type'&&v==='technical_close_cost_finalized')data=receipt?[receipt]:[];return this},order(){return this},limit(){return Promise.resolve({data,error:null})},maybeSingle:async()=>({data:data[0],error:null})};
   }}})},
   '@/lib/maintenance/closure-cost-cycle.mjs':{currentClosureSnapshot},
  });
  return GET({}, {params:Promise.resolve({id:uuid})});
 };
 for(const options of [{receipt:null},{snap:{...finalSnapshot,closure_sequence:4}},{receipt:{payload:{close_event_id:'9',result:{snapshot_id:'snapshot',closure_sequence:3}}}},{snap:{...finalSnapshot,id:'other'}}]){
  const result=await run(options);assert.equal(result.status,200);assert.equal(result.body.data.total_cost,null);assert.equal(result.body.data.cost_source,'unavailable');
 }
 const valid=await run();assert.equal(valid.body.data.total_cost,123);assert.equal(valid.body.data.cost_source,'closure_snapshot');
 const old=await run({technical:false,receipt:null});assert.equal(old.body.data.total_cost,123);
});

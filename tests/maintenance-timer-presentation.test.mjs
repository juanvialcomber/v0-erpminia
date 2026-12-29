import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { workOrderTimerPresentation } from '../lib/maintenance/work-order-timer-presentation.mjs';
import { isStaleWorkOrderTimer } from '../lib/maintenance/work-order-terrain-input.mjs';

const now = Date.parse('2026-12-28T15:00:00Z');
const longStart = '2026-12-03T00:00:00Z';
const exactLimit = '2026-12-28T03:00:00Z';
const recentStart = '2026-12-28T13:30:00Z';

test('timer presentation retains recorded seconds; exact stale threshold never sums an unverified interval', () => {
  const stale = workOrderTimerPresentation(55_022, 'running', longStart, now);
  assert.equal(stale.displaySeconds, 55_022);
  assert.equal(stale.runningSeconds, 615*3600);
  assert.equal(stale.pendingReview, true);
  assert.equal(stale.stale, true);
  assert.equal(workOrderTimerPresentation(0,'running',exactLimit,now).displaySeconds, 0);
  const under = workOrderTimerPresentation(1,'running','2026-12-28T03:00:01Z',now);
  assert.equal(under.liveEstimate, true);
  assert.equal(under.displaySeconds, 43_200);
  assert.equal(workOrderTimerPresentation(0,'paused',longStart,now).pendingReview,false);
  for(const start of [null,'bad','2026-12-29T00:00:00Z']){
    const view=workOrderTimerPresentation(0,'running',start,now);
    assert.equal(view.pendingReview,true);
    assert.equal(view.runningSeconds,null);
    assert.equal(view.displaySeconds,0);
  }
  assert.equal(workOrderTimerPresentation(NaN,'paused',null,now).displaySeconds,null);
});

const jsx = (type, props) => ({type,props});
const statePanel = 'StatePanel';
const recovery = 'StaleTimerRecovery';
const source = path => readFileSync(new URL('../components/maintenance/'+path,import.meta.url),'utf8');
const FixedDate = class extends Date { static now(){return now} };
function compile(src, mocks, globals={}){
  const exports = {};
  const code=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
  runInNewContext(code, {exports, Date:FixedDate, require:id=>mocks[id]??{}, ...globals});
  return exports;
}
const primitive=name=>name;
const common={
 'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
 'lucide-react':{},
 '@/components/ui/button':{Button:primitive('Button')},
 '@/components/ui/card':{Card:'Card',CardContent:'CardContent'},
 '@/components/ui/badge':{Badge:'Badge'},
 '@/components/ui/state-panel':{StatePanel:statePanel},
 '@/components/maintenance/stale-timer-recovery':{StaleTimerRecovery:recovery},
 // Imported helpers execute outside the VM; use its clock for omitted nowMs.
 '@/lib/maintenance/work-order-terrain-input.mjs':{isStaleWorkOrderTimer:(value,nowMs=FixedDate.now())=>isStaleWorkOrderTimer(value,nowMs)},
 '@/lib/maintenance/work-order-timer-presentation.mjs':{workOrderTimerPresentation},
};
function flatten(tree){
 const nodes=[];
 function walk(n){if(Array.isArray(n))return n.forEach(walk);if(n?.props){nodes.push(n);walk(n.props.children)}}
 walk(tree);return nodes;
}
function textContent(n){if(Array.isArray(n))return n.map(textContent).join('');if(n?.props)return textContent(n.props.children);return typeof n==='string'||typeof n==='number'?String(n):''}
function mobile(timer, {error=false, directClose=true, canEdit=true, assigned=true, actions=[], pauseOpen=false, requests=[], status='in_progress'}={}){
 let index=0;
 const useState=v=>[index++===5?pauseOpen:typeof v==='function'?v():v,()=>{}];
 const {MobileWorkOrderFlow}=compile(source('mobile-work-order-flow.tsx'),{
 ...common,react:{useState,useEffect(){},useRef:v=>({current:v})},
 'next/navigation':{useRouter:()=>({})},'next/link':{__esModule:true,default:'Link'},
 swr:{__esModule:true,default:url=>url?.endsWith('/my-work')?{data:{identityLinked:true,actions},mutate(){}}:url?.endsWith('/timer')?{data:{directCloseEnabled:directClose,canExecuteAssignedTimer:assigned,current:timer},error:error?{message:'fixture'}:null,mutate(){}}:{data:{evidence:[]},mutate(){}}},
 '@/lib/maintenance/work-order-display':{formatWorkOrderNumber:()=> 'OT sintética'},
 sonner:{toast:{warning(){},success(){}}},
 }, {fetch:mockFetch(requests),window:{crypto:{randomUUID:()=> 'request-fixture'}}});
 return MobileWorkOrderFlow({workOrderId:'fixture',assignedPersonId:'fixture-assignee',status,hasCanonicalAsset:false,canEdit,onWorkOrderChange(){}});
}
function desktop(timer, {canEdit=true, directClose=false, assigned=true, permissionOrderId='fixture', pauseOpen=false, pauseReason='Entró una OT más crítica', pauseDetail='', requests=[]}={}){
 let i=0;const fixture=[timer.timer_status,timer.total_seconds,timer.timer_start_time,canEdit,now,{workOrderId:permissionOrderId,directCloseEnabled:directClose,canExecuteAssignedTimer:assigned},false,pauseOpen,pauseReason,pauseDetail];
 const useState=v=>[i<fixture.length?fixture[i++]:typeof v==='function'?v():v,()=>{}];
 const {WorkOrderTimer}=compile(source('work-order-timer.tsx'),{...common,react:{useState,useEffect(){},useCallback:v=>v}},{fetch:mockFetch(requests)});
 return WorkOrderTimer({workOrderId:'fixture'});
}
const staleTimer={timer_status:'running',total_seconds:55022,timer_start_time:longStart};
const freshTimer={timer_status:'running',total_seconds:0,timer_start_time:recentStart};
function assertPresentation(tree){
 const nodes=flatten(tree);
 assert.ok(nodes.some(n=>n.props.className?.includes('text-4xl')&&textContent(n)==='15:17:02'));
 assert.match(textContent(tree),/Tiempo consolidado/);
 assert.match(textContent(tree),/Tramo pendiente de revisión: 615:00:00/);
 assert.match(textContent(tree),/no está sumado al total consolidado/);
}
test('actual mobile view preserves pause and close in production; no fictitious worked total',()=>{
 const tree=mobile(staleTimer);
 assertPresentation(tree);
 assert.match(textContent(tree),/Pausar trabajo/);
 assert.match(textContent(tree),/Terminar y cerrar OT/);
 assert.ok(!flatten(tree).some(n=>n.type===recovery));
 const preview=mobile(staleTimer,{directClose:false});
 assert.ok(flatten(preview).some(n=>n.type===recovery));
 assert.doesNotMatch(textContent(preview),/Terminar y cerrar OT/);
 const noAssignment=mobile(staleTimer,{assigned:false});
 assert.ok(flatten(noAssignment).some(n=>n.type===statePanel&&n.props.title==='Ejecución no autorizada'));
 assert.doesNotMatch(textContent(noAssignment),/Pausar trabajo|Terminar y cerrar OT/);
 assert.ok(!flatten(noAssignment).some(n=>n.type===recovery));
 const prior={id:'prior',title:'OT anterior',href:'/dashboard/mantenimiento/ordenes-trabajo/prior',isRunning:true,timerStartedAt:longStart};
 const other=mobile(staleTimer,{actions:[prior]});
 assert.match(textContent(other),/Abre la OT en ejecución/);
 assert.match(textContent(other),/Volver a la OT en ejecución/);
 assert.ok(!flatten(other).some(n=>n.type===recovery));
 const otherPreview=mobile(staleTimer,{actions:[prior],directClose:false});
 assert.ok(flatten(otherPreview).some(n=>n.type===recovery&&n.props.orderId==='prior'));
 const error=mobile(staleTimer,{error:true});
 assert.ok(flatten(error).some(n=>n.type===statePanel&&n.props.title==='No se pudo cargar el cronómetro'));
 assert.doesNotMatch(textContent(error),/Tramo pendiente/);
 const denied=mobile(staleTimer,{canEdit:false});
 assert.ok(flatten(denied).some(n=>n.type===statePanel&&n.props.title==='Orden de solo lectura'));
});
test('actual desktop view separates stale time and keeps existing recovery access; fresh timers still tick',()=>{
 assertPresentation(desktop(staleTimer));
 assert.ok(flatten(desktop(staleTimer)).some(n=>n.type===recovery));
 const readOnly=desktop(staleTimer,{canEdit:false});
 assertPresentation(readOnly);
 assert.ok(!flatten(readOnly).some(n=>n.type===recovery));
 assert.match(textContent(readOnly),/persona autorizada/);
 for(const view of [mobile(freshTimer),desktop(freshTimer)]){
  assert.match(textContent(view),/Tiempo en curso \(estimado\)/);
  assert.match(textContent(view),/Consolidado: 00:00:00 · Tramo activo: 01:30:00/);
  assert.ok(flatten(view).some(n=>n.props.className?.includes('text-4xl')&&textContent(n)==='01:30:00'));
  assert.doesNotMatch(textContent(view),/Tramo pendiente de revisión/);
 }
});

function mockFetch(requests) {
 return async (url, opts)=> {
  requests.push([url,JSON.parse(opts.body)]);
  return {ok:true,json:async()=>({ok:true,timer_status:'paused',total_seconds:55022,time_review_required:true})};
 };
}
const findButton=(tree,label)=>flatten(tree).find(n=>n.type==='Button'&&textContent(n).trim()===label);
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('production assigned stale desktop can pause and terminate; general ED, unknown or another-order grant cannot',async()=>{
 const requests=[];
 const staleDesktop=desktop(staleTimer,{directClose:true,assigned:true,requests});
 assert.ok(!flatten(staleDesktop).some(n=>n.type===recovery));
 assert.ok(findButton(staleDesktop,'Pausar'));
 assert.match(textContent(staleDesktop),/Detener el cronómetro no cierra la OT/);
 findButton(staleDesktop,'Detener cronómetro').props.onClick();
 await tick();
 assert.deepEqual(requests,[['/api/maintenance/work-orders/fixture/timer',{action:'terminate',notes:null}]]);
 const paused=desktop(staleTimer,{directClose:true,assigned:true,pauseOpen:true,requests});
 findButton(paused,'Confirmar pausa').props.onClick();
 await tick();
 assert.deepEqual(requests[1],['/api/maintenance/work-orders/fixture/timer',{action:'pause',notes:'Entró una OT más crítica'}]);
 const noReason=desktop(staleTimer,{directClose:true,assigned:true,pauseOpen:true,pauseReason:'',requests});
 const confirm=findButton(noReason,'Confirmar pausa');
 assert.equal(confirm.props.disabled,false);
 assert.match(textContent(noReason),/Motivo de la pausa \(opcional\)/);
 confirm.props.onClick();
 await tick();
 assert.deepEqual(requests[2],['/api/maintenance/work-orders/fixture/timer',{action:'pause',notes:null}]);
 const another=desktop(staleTimer,{directClose:true,assigned:true,pauseOpen:true,pauseReason:'Otro',requests});
 assert.equal(findButton(another,'Confirmar pausa').props.disabled,false);
 findButton(another,'Confirmar pausa').props.onClick();
 await tick();
 assert.deepEqual(requests[3],['/api/maintenance/work-orders/fixture/timer',{action:'pause',notes:'Otro'}]);
 const preview=desktop(freshTimer,{directClose:false,pauseOpen:true,pauseReason:'',requests});
 assert.equal(findButton(preview,'Confirmar pausa').props.disabled,true);
 findButton(preview,'Confirmar pausa').props.onClick();
 await tick();
 assert.equal(requests.length,4);
 for(const options of [{assigned:false},{assigned:null},{assigned:true,permissionOrderId:'other'}]){
   const denied=desktop(staleTimer,{directClose:true,canEdit:true,requests,...options});
   assert.ok(!findButton(denied,'Pausar'));
   assert.ok(!findButton(denied,'Detener cronómetro'));
   assert.ok(!flatten(denied).some(x=>x.type===recovery));
 }
 assert.equal(requests.length,4);
});
test('assigned stale mobile executes direct pause and close through existing routes only',async()=>{
 const requests=[];
 const running=mobile(staleTimer,{directClose:true,assigned:true,requests});
 findButton(running,'Terminar y cerrar OT').props.onClick();
 await tick();
 assert.deepEqual(requests,[['/api/maintenance/work-orders/fixture/close',{request_id:'request-fixture'}]]);
 const form=mobile(staleTimer,{directClose:true,assigned:true,pauseOpen:true,requests});
 findButton(form,'Confirmar pausa').props.onClick();
 await tick();
 assert.deepEqual(requests[1],['/api/maintenance/work-orders/fixture/timer',{action:'pause',notes:null}]);
 const denied=mobile(staleTimer,{directClose:true,assigned:false,pauseOpen:true,requests});
 assert.ok(!findButton(denied,'Confirmar pausa'));
 assert.ok(!findButton(denied,'Terminar y cerrar OT'));
 assert.equal(requests.length,2);
});

const routeSource=()=>readFileSync(new URL('../app/api/maintenance/work-orders/[id]/timer/route.ts',import.meta.url),'utf8');
function routeFixture({assigned=true,access='ED',role='admin',active=true,operational=true}={}){
 const calls=[];
 const chain={select(){return this},eq(){return this},like(){return this},order(){return this},maybeSingle:async()=>({data:{id:'fixture',created_by:operational?'creator':null,status:active?'in_progress':'completed',timer_status:'running',timer_start_time:longStart,total_timer_seconds:55022,total_timer_minutes:0}}),limit:async()=>({data:[]})};
 const denied={ok:false,response:{status:403}};
 const guard=assigned?{ok:true}:denied;
 const {GET,POST}=compile(routeSource(),{
  'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status??200})}},
  '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,userId:'u',organizationId:'org',role,supabase:{from:()=>chain,rpc:async(name,args)=>{calls.push([name,args]);return {data:{ok:true,time_review_required:true}}}}})},
  '@/lib/api/module-access':{getModuleAccessLevel:async()=>access,MODULE_KEYS:{MANT_OPERACIONES:'ops'}},
  '@/lib/maintenance/work-order-execution-access':{requireAssignedMaintenanceExecution:async()=>guard},
  '@/lib/maintenance/work-order-scope':{requireOperationalMaintenanceWorkOrder:async()=>operational?{ok:true}:{ok:false,status:409}},
  '@/lib/maintenance/atomic-close-api.mjs':{atomicClosePreviewAllowed:()=>false},
 },{process:{env:{VERCEL_ENV:'production'}}});
 const params={params:Promise.resolve({id:'fixture'})};
 return {GET:()=>GET({},params),POST:action=>POST({json:async()=>({action})},params),calls};
}
test('timer route separates editing from assigned execution and rechecks on POST through the same production writer',async()=>{
 for(const [options,allowed,editing] of [
  [{assigned:true,access:'LEC',role:'tecnico'},true,true],
  [{assigned:false,access:'ED'},false,true],
  [{assigned:false,access:'LEC'},false,false],
  [{assigned:true,active:false},false,false],
  [{assigned:true,operational:false},false,false],
 ]){
  const route=routeFixture(options), response=await route.GET();
  assert.equal(response.body.directCloseEnabled,true);
  assert.equal(response.body.canEdit,editing);
  assert.equal(response.body.canExecuteAssignedTimer,allowed);
 }
 const assigned=routeFixture({assigned:true,access:'LEC',role:'tecnico'});
 for(const action of ['pause','terminate'])assert.equal((await assigned.POST(action)).status,200);
 assert.equal(assigned.calls.length,2);
 assert.deepEqual(assigned.calls.map(([writer,args])=>[writer,args.p_action]),[['motil_assigned_timer_action_v1','pause'],['motil_assigned_timer_action_v1','terminate']]);
 assert.equal((await assigned.POST('recover_stale')).status,503);
 assert.equal(assigned.calls.length,2);
 const generalEditor=routeFixture({assigned:false,access:'ED'});
 for(const action of ['pause','terminate'])assert.equal((await generalEditor.POST(action)).status,403);
 assert.equal(generalEditor.calls.length,0);
});

test('real mechanic detail permits pause for running timer even when persisted OT status is assigned/open, and never offers production preview switch',async()=>{
 const requests=[];
 for (const status of ['assigned','open','pending','planned']) {
  const tree=mobile(freshTimer,{status,requests});
  assert.ok(findButton(tree,'Pausar trabajo'));
  assert.ok(findButton(tree,'Terminar y cerrar OT'));
  assert.ok(!findButton(tree,'Iniciar trabajo'));
 }
 const current={id:'prior',title:'OT anterior',href:'/dashboard/mantenimiento/ordenes-trabajo/prior',isRunning:true,timerStartedAt:recentStart};
 const tree=mobile({timer_status:'idle',total_seconds:0,timer_start_time:null},{status:'assigned',actions:[current],requests});
 assert.match(textContent(tree),/pausa sin comentario obligatorio o ciérrala/);
 assert.ok(!findButton(tree,'Pausar OT actual e iniciar esta'));
 assert.equal(findButton(tree,'Iniciar trabajo').props.disabled,true);
 assert.ok(flatten(tree).some(n=>n.type==='Link'&&n.props.href===current.href));
 assert.equal(requests.length,0);
 const preview=mobile({timer_status:'idle',total_seconds:0,timer_start_time:null},{status:'assigned',directClose:false,actions:[current]});
 assert.ok(findButton(preview,'Pausar OT actual e iniciar esta'));
});

test('prior assigned timer presents fresh and exact 12-hour boundary using the same clock',()=>{
 const idle={timer_status:'idle',total_seconds:0,timer_start_time:null};
 const prior={id:'prior',title:'OT anterior',href:'/dashboard/mantenimiento/ordenes-trabajo/prior',isRunning:true};
 const before=mobile(idle,{status:'assigned',actions:[{...prior,timerStartedAt:'2026-12-28T03:00:01Z'}]});
 assert.match(textContent(before),/pausa sin comentario obligatorio o ciérrala/);
 assert.doesNotMatch(textContent(before),/lleva al menos 12 horas/);
 assert.equal(findButton(before,'Iniciar trabajo').props.disabled,true);
 const boundary=mobile(idle,{status:'assigned',actions:[{...prior,timerStartedAt:exactLimit}]});
 assert.match(textContent(boundary),/lleva al menos 12 horas activo \(12:00:00\)/);
 assert.match(textContent(boundary),/pendiente de revisión, no es trabajo consolidado/);
 assert.doesNotMatch(textContent(boundary),/pausa sin comentario obligatorio o ciérrala/);
 assert.equal(findButton(boundary,'Iniciar trabajo').props.disabled,true);
});

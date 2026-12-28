import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { buildAssignedWorkActions, assignedWorkState } from '../lib/maintenance/my-work-priority.mjs';

const root = '../';
const file = p => readFileSync(new URL(root+p, import.meta.url), 'utf8');
function compile(src, mocks) {
 const exports = {};
 const code = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(code,{exports, require:id=>mocks[id]??{}});
 return exports;
}
function fixtureRows() {
 const statuses = ['open','assigned','planned','pending','in_progress','paused','completed','closed','cancelled','canceled','waiting'];
 return statuses.map((status,i)=>({id:String(i).padStart(4,'0'),work_order_number:'OT-'+i,title:'Tarea '+i,status,timer_status:i===4?'running':i===5?'paused':'idle',organization_id:'org-a',assigned_person_id:'person-a',created_by:'author'}));
}
function routeHarness(rows,{profile='profile-a',person='person-a',role='Mecánico',linked=true,ambiguous=false,authorized=true}={}){
 let pages=0;const calls=[];
 const tables={
  auth_profile_identity_links:[{auth_user_id:'auth-a',profile_id:profile}],
  profiles:[{id:profile,organization_id:'org-a',cargo_id:'cargo-a'}],
  cargos:[{id:'cargo-a',name:role}],
  people:linked?[{id:person,profile_id:profile,organization_id:'org-a',employment_status:'active'},...(ambiguous?[{id:'person-alt',profile_id:profile,organization_id:'org-a',employment_status:'active'}]:[])]:[],
  maintenance_work_orders:rows,
 };
 function from(table){
  let list=[...tables[table]], max=Infinity;
  const q={select(){return this},eq(k,v){list=list.filter(r=>r[k]===v);return this},in(k,v){list=list.filter(r=>v.includes(r[k]));return this},not(k,op,v){assert.equal(op,'is');list=list.filter(r=>r[k]!==v);return this},gt(k,v){list=list.filter(r=>r[k]>v);return this},order(k){list.sort((a,b)=>a[k].localeCompare(b[k]));return this},limit(n){max=n;return this},maybeSingle:async()=>({data:list[0]??null}),then(resolve){if(table==='maintenance_work_orders')pages++;return Promise.resolve({data:list.slice(0,max)}).then(resolve)}};
  calls.push(table);return q;
 }
 const {GET}=compile(file('app/api/maintenance/my-work/route.ts'),{
  'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200})}},
  '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,authUserId:'auth-a',organizationId:'org-a',supabase:{from}})},
  '@/lib/api/module-access':{MODULE_KEYS:{MANT_OPERACIONES:'maintenance'},requireModuleAccess:async()=>authorized?{authorized:true,user:{id:'auth-a'},canWrite:false}:{authorized:false,response:{status:403}}},
  '@/lib/maintenance/viewer-mode':{resolveMaintenanceViewerMode:c=>c==='Mecánico'?'execution':'other'},
  '@/lib/maintenance/work-order-calendar-date.mjs':{chileTodayDateKey:()=> '2026-12-28'},
  '@/lib/maintenance/my-work-priority.mjs':{buildAssignedWorkActions},
 });
 return {get:includeHistory=>GET({nextUrl:{searchParams:new URLSearchParams(includeHistory?'includeHistory=1':'')}}),pages:()=>pages,calls};
}
test('real GET keeps active actions isolated; full history preserves exact assignment and tenant beyond 200 rows',async()=>{
 const rows=fixtureRows();
 rows.push(...Array.from({length:245},(_,i)=>({...rows[6],id:'h'+String(i).padStart(4,'0')})));
 rows.push({...rows[4],id:'alien',assigned_person_id:'person-b'},{...rows[4],id:'tenant',organization_id:'org-b'},{...rows[4],id:'imported',created_by:null});
 const harness=routeHarness(rows);
 const list=await harness.get(true);
 assert.equal(list.status,200);
 assert.equal(list.body.actions.length,6);
 assert.equal(list.body.history.length,250);
 assert.equal(harness.pages(),2);
 assert.ok(list.body.actions.some(x=>x.status==='paused'));
 assert.ok(list.body.history.some(x=>x.status==='closed'));
 assert.ok([...list.body.actions,...list.body.history].every(x=>!['alien','tenant','imported'].includes(x.id)));
 assert.ok(list.body.history.every(x=>!x.isRunning));
 const normal=await harness.get(false);
 assert.equal(normal.body.history,undefined);
 assert.deepEqual(normal.body.actions,list.body.actions);
});
test('real GET rejects unauthorized and ambiguous profiles; another mechanic never receives A orders',async()=>{
 const rows=fixtureRows();
 for(const config of [{authorized:false},{ambiguous:true},{role:'Gerente'}]){
  const h=routeHarness(rows,config);
  assert.equal((await h.get(true)).status,403);
  assert.ok(!h.calls.includes('maintenance_work_orders'));
 }
 const missing=await routeHarness(rows,{linked:false}).get(true);
 assert.equal(missing.body.identityLinked,false);
 assert.equal(missing.body.actions.length,0);
 const b=await routeHarness(rows,{person:'person-b'}).get(true);
 assert.equal(b.body.actions.length,0);
 assert.equal(b.body.history.length,0);
});
const jsx=(type,props)=>({type,props});
function flatten(tree){
 const out=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(n?.props){out.push(n);walk(n.props.children)}}walk(tree);return out;
}
function text(n){return Array.isArray(n)?n.map(text).join(''):n?.props?text(n.props.children):typeof n==='string'||typeof n==='number'?String(n):''}
function render(data,initial=['all','',0]){
 let cursor=0, state=[...initial], url;
 const mocks={
 'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},react:{useEffect(){},useRef:v=>({current:v}),useState:v=>{const i=cursor++;if(i>=state.length)state[i]=v;return [state[i],next=>{state[i]=next}]}},
 'next/link':{__esModule:true,default:'Link'},swr:{__esModule:true,default:key=>{if(key?.includes('/my-work')){url=key;return {data,mutate(){}}}return {}}},
 'sonner':{},'lucide-react':{},'@/components/ui/badge':{Badge:'Badge'},'@/components/ui/button':{Button:'Button'},'@/components/ui/state-panel':{StatePanel:'StatePanel'},'@/lib/maintenance/my-work-priority.mjs':{assignedWorkState},
 };
 const {MobileTerrainPanel}=compile(file('components/maintenance/mobile-terrain-panel.tsx'),mocks);
 return {draw(){cursor=0;const tree=MobileTerrainPanel({canCreateEmergencyWorkOrder:false});assert.equal(url,'/api/maintenance/my-work?includeHistory=1');return tree}};
}
const btn=(tree,label)=>flatten(tree).find(n=>n.type==='Button'&&text(n)===label);
test('actual Mis OT view filters, paginates, searches and exposes contextual links, never writes from history',()=>{
 const rows=fixtureRows();
 const actions=buildAssignedWorkActions(rows.slice(0,6),'2026-12-28');
 const history=buildAssignedWorkActions([...rows.slice(6),...Array.from({length:12},(_,i)=>({...rows[6],id:'h'+i,work_order_number:'HIST-'+i}))],'2026-12-28',true);
 const h=render({actions,history,identityLinked:true,generatedAt:'fixture'});
 let tree=h.draw();
 assert.equal(flatten(tree).filter(n=>n.type==='Link'&&n.props.href.includes('/ordenes-trabajo/')).length,10);
 assert.match(text(tree),/Todas \(23\)/);
 assert.match(text(tree),/1–10 de 23/);
 btn(tree,'Siguiente').props.onClick();
 tree=h.draw();
 assert.match(text(tree),/11–20 de 23/);
 btn(tree,'Pausadas (1)').props.onClick();
 tree=h.draw();
 assert.match(text(tree),/Reanudar o cerrar/);
 assert.match(text(tree),/1–1 de 1/);
 assert.equal(flatten(tree).filter(n=>n.type==='Link'&&n.props.href.includes('/ordenes-trabajo/')).length,1);
 btn(tree,'Cerradas (14)').props.onClick();
 tree=h.draw();
 assert.match(text(tree),/Ver historial/);
 assert.doesNotMatch(text(tree),/Reanudar o cerrar|Pausar o cerrar/);
 const search=flatten(tree).find(n=>n.type==='input'&&n.props.type==='search');
 search.props.onChange({target:{value:'HIST-11'}});
 tree=h.draw();
 assert.match(text(tree),/HIST-11/);
 assert.match(text(tree),/1–1 de 1/);
 search.props.onChange({target:{value:'no coincide'}});
 assert.ok(flatten(h.draw()).some(x=>x.type==='StatePanel'&&x.props.title==='No hay OT para este filtro'));
 assert.ok(flatten(render({actions:[],history:[],identityLinked:true}).draw()).some(x=>x.type==='StatePanel'&&x.props.title==='No tienes OT asignadas'));
});

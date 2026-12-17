import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {miningPlanningInboxItems,resolveMiningPlanningRole} from '../lib/dashboard/mining-planning-home.mjs';
const root=process.env.N3_PLANNING_ROLE_BASELINE==='1'?new URL('file:///tmp/n3-preflight/base/'):new URL('../',import.meta.url);
const extract=(path,start,end)=>{const s=readFileSync(new URL(path,root),'utf8'),a=s.indexOf(start),b=s.indexOf(end,a);assert.ok(a>=0&&b>a&&s.indexOf(start,a+1)===-1);return s.slice(a,b).trimEnd()};
const role=extract('lib/dashboard/mining-planning-home.mjs','export function resolveMiningPlanningRole(',"// Gantt's existing API permits review through the specific ED grant, not LEC.").replace(/^export /,'');
const classify=runInNewContext(role+'\nresolveMiningPlanningRole',{}, {timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
const body=extract('components/dashboard/mining-planning-home.tsx','  const scope=','  const daily=');
const keys=runInNewContext('(access)=>{'+stripTypeScriptTypes(body,{mode:'strip'})+'\nreturn JSON.stringify([dailyKey,inboxKey])}',{DAILY:'/api/produccion/minas/daily',INBOX:'/api/actions/inbox'}, {timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
const access={ready:true,error:false,hasCargo:true,cargoId:'cargo-a',userId:'user-a',organizationId:'org-a',canView:()=>true};
test('the two exact lead title variants already recognized by Minas Gantt resolve the same planning home',()=>{
 assert.equal(classify('JEFE ING. PLA MINA'),'mining_planning_lead');
 assert.equal(classify('JEFE ING PLA MINA'),'mining_planning_lead');
 assert.equal(classify('  Jefe  Ing Pla Mina  '),'mining_planning_lead');
});
test('the assistant remains distinct; generic, conflicting and unclassified cargo names never gain a planning persona',()=>{
 assert.equal(classify('ASISTENTE INGENIERÍA Y PLANIFICACIÓN MINAS'),'mining_planning_support');
 for(const v of [null,'','Jefe de Planificación','JEFE ING PLA MINA PEUMO','JEFE ING PLA MINA / GEOLOGIA','JEFE INGENIERIA Y PROYECTOS'])assert.equal(classify(v),null);
});
test('a verified cargo change cannot reuse the former cargo daily or task cache key for the same user and organization',()=>{
 const a=JSON.parse(keys(access)),b=JSON.parse(keys({...access,cargoId:'cargo-b'}));
 for(let i=0;i<2;i++){assert.notDeepEqual(a[i],b[i]);assert.equal(a[i][2],JSON.stringify(['user-a','cargo-a']));assert.equal(b[i][2],JSON.stringify(['user-a','cargo-b']));assert.equal(a[i][0],b[i][0])}
});
test('keys preserve existing user and tenant isolation, and read-denied or unresolved access does not fetch daily data',()=>{
 const a=JSON.parse(keys(access));for(const patch of [{userId:'other-user'},{organizationId:'other-org'}]){const b=JSON.parse(keys({...access,...patch}));assert.notDeepEqual(a[0],b[0]);assert.notDeepEqual(a[1],b[1])}
 for(const patch of [{ready:false},{error:true},{hasCargo:false},{cargoId:null},{userId:null},{organizationId:null}])assert.deepEqual(JSON.parse(keys({...access,...patch})),[null,null]);
 const denied=JSON.parse(keys({...access,canView:()=>false}));assert.equal(denied[0],null);assert.ok(denied[1]);
});

test('planning tasks require the active verified cargo and existing production edit grant', async () => {
 const block=extract('app/api/actions/inbox/route.ts','  const planningRole =','  let geologyReviewedTasks:');
 const keys=extract('app/api/actions/inbox/route.ts','const MINING_PLAN_TASKS:', '\n\nfunction defaultModuleRoute');
 const load=runInNewContext(
   '(async (context,profile,cargoName,getUserModuleAccess,readMines)=>{'+
   stripTypeScriptTypes(keys+'\n'+block,{mode:'strip'})+'\nreturn {planningTasks,planningSourceUnavailable}})',
   {miningPlanningInboxItems,resolveMiningPlanningRole,currentChileDate:()=> '2026-12-17',MODULE_KEYS:{PROD_OPERACIONES:'prod_operaciones'}},
   {timeout:1000,contextCodeGeneration:{strings:false,wasm:false}},
 );
 const context={userId:'user-a',organizationId:'org-a'};
 const profile={status:'active',cargo_id:'cargo-a'};
 const lead='JEFE ING. PLA MINA';
 const assistant='ASISTENTE INGENIERÍA Y PLANIFICACIÓN MINAS';
 const grant=(cargoName,level='ED',cargoId='cargo-a')=>async()=>({hasCargo:true,cargoId,cargoName,access:{prod_operaciones:level}});
 let reads=0;
 const read=async(scope)=>{
   assert.equal(scope,context);
   reads++;
   return {program:{state:'received'},stock:{state:'available',end:'2026-12-16'},statistics:{state:'unavailable'}};
 };
 for(const [candidate,name,access] of [
   [profile,lead,grant(lead,'SR')],
   [profile,lead,grant(lead,'LEC')],
   [profile,lead,grant(lead,'ED','former-cargo')],
   [profile,lead,grant(assistant)],
   [{...profile,status:'inactive'},lead,grant(lead)],
   [profile,'Jefe de Planificación',grant(lead)],
 ]){
   assert.equal((await load(context,candidate,name,access,read)).planningTasks.length,0);
 }
 assert.equal(reads,0);
 for(const [name,expected] of [[lead,'owner'],[assistant,'support']]){
   const result=await load(context,profile,name,grant(name),read);
   assert.equal(result.planningTasks.length,1);
   assert.equal(result.planningTasks[0].responsibility,expected);
   assert.equal(result.planningTasks[0].organization_id,context.organizationId);
   assert.equal(result.planningTasks[0].task_key,'geology:current_plan:missing');
   assert.equal(result.planningSourceUnavailable,true);
 }
 assert.equal(reads,2);
});

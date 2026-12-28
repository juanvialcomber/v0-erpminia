import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reportedBoxCounts,catalogBoxEvidence} from '../lib/geology-ai/testigoteca-reported-counts.mjs';
// Vercel postbuild inherits production mode; React's act API is test-only.
process.env.NODE_ENV = 'test';
const row=(other={})=>({id:'row1',operation_date:'2026-08-17',shift_code_raw:'Turno A',box_count:'8',source_file:'Reporte.xlsx',source_sheet:'BaseDatos',source_row:4689,source_file_sha256:'a'.repeat(64),...other});

test('same exact source row repeated counts once; distinct shift remains separate, no inferred inventory',()=>{
 const b=row({id:'row2',shift_code_raw:'Turno B',box_count:'6',source_row:4692});
 const old=row({id:'row3',operation_date:'2026-08-16',box_count:50,source_row:4688});
 const r=reportedBoxCounts([row(),row({id:'copy'}),b,old]);
 assert.equal(r.state,'available');assert.equal(r.lastDate,'2026-08-17');assert.equal(r.evidenceRows,3);
 assert.deepEqual(r.latestRows.map(x=>[x.shift,x.count,x.line]),[['Turno A',8,4689],['Turno B',6,4692]]);
 assert.equal(Object.hasOwn(r,'totalBoxes'),false);
 assert.doesNotMatch(JSON.stringify(r),/a{64}/);
});

test('zero report is genuine; missing, malformed, and truncated sources cannot certify no records',()=>{
 const zero=reportedBoxCounts([row({box_count:'0'})]);assert.equal(zero.state,'available');assert.equal(zero.latestRows[0].count,0);
 assert.equal(reportedBoxCounts([row({box_count:null})]).state,'empty');
 assert.equal(reportedBoxCounts([],false).state,'partial');
 for(const bad of [row({box_count:'1.5'}),row({box_count:-1}),row({box_count:''}),row({operation_date:'2026-02-30'}),row({source_row:null})]){
  const r=reportedBoxCounts([bad]);assert.equal(r.state,'partial');assert.equal(r.invalidRows,1);assert.equal(r.latestRows.length,0);
 }
 assert.equal(reportedBoxCounts([row()],false).state,'partial');
});

test('different versions with a different count are not suppressed or added; latest source view is bounded',()=>{
 const first=row(), conflict=row({id:'newer',box_count:9});
 const secondVersion=row({id:'version',box_count:8,source_file_sha256:'b'.repeat(64)});
 assert.equal(reportedBoxCounts([first,conflict,secondVersion]).latestRows.length,3);
 const many=Array.from({length:21},(_,i)=>row({id:String(i+1),source_row:i+1}));
 const r=reportedBoxCounts(many);assert.equal(r.latestRows.length,20);assert.equal(r.moreLatestRows,true);assert.equal(r.evidenceRows,21);
});
test('catalog uses independent exact counts and never changes a failed query into zero',()=>{
 assert.deepEqual(catalogBoxEvidence({count:0,error:null},{count:537,data:[{operation_date:'2026-08-17'}]}),{physicalBoxes:0,linkedReportRows:537,lastReportedDate:'2026-08-17'});
 assert.deepEqual(catalogBoxEvidence({error:{code:'failed'},count:0},{error:{code:'failed'},count:0}),{physicalBoxes:null,linkedReportRows:null,lastReportedDate:null});
 assert.equal(catalogBoxEvidence({count:null},{count:0,data:[]}).physicalBoxes,null);
});
test('read-only metrics remain scoped to the existing organization, per-hole counts and no writes',()=>{
 const route=readFileSync('app/api/produccion/geologia/testigoteca/route.ts','utf8');
 const get=route.split('export async function POST')[0];
 assert.match(get,/requireModuleAccess\(request, MODULE_KEYS.PROD_GEOLOGIA\)/);
 assert.match(get,/from\('production_geology_core_boxes'\)\.select\('id',\{head:true,count:'exact'\}\)\.eq\('organization_id', organizationId\)/);
 assert.match(get,/\.select\('operation_date',\{count:'exact'\}\)\.eq\('organization_id',organizationId\)\s*\.not\('canonical_drill_hole_id','is',null\)\.not\('box_count','is',null\)/);
 assert.match(get,/\.eq\('organization_id', organizationId\)\.eq\('canonical_drill_hole_id', holeId\)/);
 assert.match(get,/reportedBoxes: reportedBoxCounts\(\(reports.data \|\| \[\]\).slice\(0,1000\)/);
 assert.doesNotMatch(get,/\.(insert|update|delete|rpc)\(/);
 const ui=readFileSync('components/production/geologia-testigoteca.tsx','utf8');
 assert.match(ui,/Cajas físicas registradas/);assert.match(ui,/Partes con conteo y sondaje vinculado/);assert.match(ui,/No suma turnos, no acredita recepción/);
 assert.match(ui,/detail.inventoryReady && detail.canWrite/);
});
test('actual catalog route counts across authorized organization separately and does not use a capped sample as inventory',async()=>{
 const {default:ts}=await import('typescript');
 const {runInNewContext}=await import('node:vm');
 const input=await import('../lib/geology-ai/testigoteca-input.mjs');
 const helpers=await import('../lib/geology-ai/testigoteca-reported-counts.mjs');
 const o='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
 const fixtures={production_drill_holes:[{id:'h1',organization_id:o,hole_code:'A'}],
 production_geology_core_boxes:[{id:'b1',organization_id:other}],
 production_drilling_source_reports:[{organization_id:o,canonical_drill_hole_id:'h1',box_count:0,operation_date:'2026-08-17'},
 {organization_id:o,canonical_drill_hole_id:'h1',box_count:8,operation_date:'2026-08-16'},
 {organization_id:o,canonical_drill_hole_id:null,box_count:7,operation_date:'2026-08-18'},
 {organization_id:o,canonical_drill_hole_id:'h1',box_count:null,operation_date:'2026-08-19'},
 {organization_id:other,canonical_drill_hole_id:'h2',box_count:10,operation_date:'2026-08-20'}]};
 let sourceError=false,allowed=true;
 const calls=[];
 function from(table){
  let rows=[...fixtures[table]],opts={},max=Infinity;
  const q={select(fields,options={}){opts=options;return this},eq(k,v){calls.push([table,k,v]);rows=rows.filter(x=>x[k]===v);return this},
   not(k,op,v){assert.equal(op,'is');assert.equal(v,null);rows=rows.filter(x=>x[k]!==null&&x[k]!==undefined);return this},
   ilike(){return this},order(k,settings={}){rows.sort((a,b)=>String(a[k]).localeCompare(String(b[k]))*(settings.ascending===false?-1:1));return this},
   limit(n){max=n;return this},then(resolve){return Promise.resolve({data:opts.head?null:rows.slice(0,max),count:opts.count?rows.length:null,error:sourceError&&table==='production_drilling_source_reports'?{code:'unknown'}:null}).then(resolve)}};
  return q;
 }
 const source=readFileSync('app/api/produccion/geologia/testigoteca/route.ts','utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 const mock={'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200,headers:opts?.headers})}},
  '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,organizationId:o,userId:'u',supabase:{from}})},
  '@/lib/api/module-access':{getModuleAccessLevel:async()=> 'LEC',MODULE_KEYS:{PROD_GEOLOGIA:'geo'},requireModuleAccess:async()=>allowed?{authorized:true}:{authorized:false,response:{status:403}}},
  '@/lib/geology-ai/testigoteca-input.mjs':input,'@/lib/geology-ai/testigoteca-reported-counts.mjs':helpers};
 runInNewContext(compiled,{exports,require:key=>mock[key]??{}});
 const get=()=>exports.GET({nextUrl:{searchParams:new URLSearchParams()}});
 const result=await get();assert.equal(result.status,200);assert.deepEqual(result.body.boxEvidence,{physicalBoxes:0,linkedReportRows:2,lastReportedDate:'2026-08-17'});
 assert.ok(calls.some(([table,k,v])=>table==='production_drilling_source_reports'&&k==='organization_id'&&v===o));
 sourceError=true;const unavailable=await get();assert.equal(unavailable.status,200);assert.deepEqual(unavailable.body.boxEvidence,{physicalBoxes:0,linkedReportRows:null,lastReportedDate:null});
 allowed=false;assert.equal((await get()).status,403);
});
test('actual Testigoteca screen reads documentary counts and inventory independently with source location',async()=>{
 const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url);
 const {runInNewContext}=await import('node:vm');
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'https://fixture.invalid/dashboard/produccion/geologia?tab=testigoteca'});
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;
 Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
 const React=require('react'),{render,screen,fireEvent,cleanup}=require('@testing-library/react');
 const ts=require('typescript');
 const hole={id:'00000000-0000-4000-8000-000000000001',hole_code:'Fixture sondaje',drilling_domain:'diamond',drilled_depth_m:30};
 const catalog={holes:[hole],boxMatch:null,more:false,inventoryReady:true,boxEvidence:{physicalBoxes:0,linkedReportRows:537,lastReportedDate:'2026-08-17'}};
 const detail={hole,profile:null,boxes:[],moreBoxes:false,inventoryReady:true,canWrite:false,holeImages:0,rigEvidenceTruncated:false,rigs:[],movements:[],
  reportedBoxes:reportedBoxCounts([row(),row({id:'b',shift_code_raw:'Turno B',box_count:6,source_row:4692})])};
 const stub=()=>null,plain=tag=>({children,...props})=>{delete props.variant;delete props.size;return React.createElement(tag,props,children)};
 const mocks={'next/link':{default:plain('a')},swr:{default:key=>({data:!key?undefined:key.includes('holeId=')?detail:catalog,isLoading:false,mutate:()=>Promise.resolve()})},
  'lucide-react':{Archive:stub,Box:stub,Camera:stub,Drill:stub,History:stub,Search:stub,TestTube2:stub},
  '@/components/ui/button':{Button:plain('button')},'@/components/ui/input':{Input:plain('input')},'@/components/ui/label':{Label:plain('label')},
  '@/components/ui/tabs':{Tabs:({children})=>React.createElement('div',null,children),TabsList:plain('div'),TabsTrigger:({children})=>React.createElement('button',null,children),TabsContent:({value,children})=>value==='boxes'?React.createElement('div',null,children):null},
  '@/components/production/geologia-box-photos':{GeologiaBoxPhotos:stub}};
 const exported={};
 const compiled=ts.transpileModule(readFileSync('components/production/geologia-testigoteca.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(compiled,{exports:exported,require:key=>mocks[key]??require(key),window:dom.window,URL,URLSearchParams});
 try{
  render(React.createElement(exported.GeologiaTestigoteca));
  const summary=screen.getByLabelText('Inventario físico y partes documentales');
  assert.match(summary.textContent,/Cajas físicas registradas0/);assert.match(summary.textContent,/Partes con conteo y sondaje vinculado537/);
  fireEvent.click(screen.getByRole('button',{name:/Fixture sondaje/}));
  assert.match(screen.getByLabelText('Inventario de cajas').textContent,/0 cajas registradas/);
  const parts=screen.getByLabelText('Conteos informados del sondaje');assert.match(parts.textContent,/Turno A · 8 cajas informadas/);assert.match(parts.textContent,/Turno B · 6 cajas informadas/);
  assert.match(parts.textContent,/Reporte.xlsx · BaseDatos · fila 4692/);assert.doesNotMatch(parts.textContent,/14 cajas/);
  assert.equal(screen.queryByRole('button',{name:'Recibir caja'}),null);
 }finally{cleanup();dom.window.close()}
});

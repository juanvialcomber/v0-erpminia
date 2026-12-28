import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {boxCode,holeSearch,testigotecaAction} from '../lib/geology-ai/testigoteca-input.mjs';

test('literal field label allows internal ASCII spaces without changing box grammar',()=>{
  assert.equal(holeSearch(' DP 26-17 '),'DP 26-17');
  assert.equal(holeSearch('ONP-26.08'),'ONP-26.08');
  assert.equal(holeSearch('Dp  26-17'),'Dp  26-17');
  assert.equal(boxCode('DP 26-17'),null);
  assert.equal(boxCode(' cx-42 '),'CX-42');
  assert.equal(testigotecaAction({action:'receive',holeId:'00000000-0000-0000-0000-000000000001',code:'DP 26-17',number:1,from:0,to:3,location:'Bodega A',reason:'Recepción'}),null);
  for(const value of ['%','DP%','DP*','DP,26','DP(26)','DP\\26','DP\t26','DP\n26','DP\u00a026','DP?26','A'.repeat(49)])assert.equal(holeSearch(value),null,value);
});

test('scoped GET searches literal source labels, preserves ambiguity and avoids invalid exact box reads',async()=>{
  const {default:ts}=await import('typescript');
  const helpers=await import('../lib/geology-ai/testigoteca-reported-counts.mjs');
  const input=await import('../lib/geology-ai/testigoteca-input.mjs');
  const org='00000000-0000-4000-8000-000000000001',outside='00000000-0000-4000-8000-000000000002';
  const holes=[
    {id:'h1',organization_id:org,hole_code:'DP 26-17'},
    {id:'h2',organization_id:org,hole_code:'DP 26-17'},
    {id:'h3',organization_id:org,hole_code:'DP26-17'},
    {id:'h4',organization_id:org,hole_code:'ONP-26.08'},
    {id:'h5',organization_id:outside,hole_code:'DP 26-17'},
    {id:'h6',organization_id:org,hole_code:'DP_26'},
    {id:'h7',organization_id:org,hole_code:'DPX26'},
  ];
  const boxes=[{id:'b1',organization_id:org,box_code:'CX-42',drill_hole_id:'h1'},
    {id:'b2',organization_id:outside,box_code:'CX-42',drill_hole_id:'h5'}];
  const calls=[];let allowed=true,inventoryError=null;
  function from(table){
    calls.push([table,'from']);
    let rows=[...(table==='production_drill_holes'?holes:table==='production_geology_core_boxes'?boxes:[])],opts={},max=Infinity,single=false;
    const error=()=>table==='production_geology_core_boxes'?inventoryError:null;
    return {select(fields,options={}){opts=options;return this;},
      eq(k,v){calls.push([table,k,v]);rows=rows.filter(r=>r[k]===v);return this;},
      ilike(k,v){calls.push([table,'ilike',k,v]);const literal=v.slice(1,-1).replace(/\\_/g,'_').toLowerCase();rows=rows.filter(r=>r[k].toLowerCase().includes(literal));return this;},
      order(){return this;},limit(n){max=n;calls.push([table,'limit',n]);return this;},
      maybeSingle(){single=true;return this;},
      then(resolve){return Promise.resolve({data:opts.head?null:single?rows[0]??null:rows.slice(0,max),count:opts.count?rows.length:null,error:error()}).then(resolve);}};
  }
  const source=readFileSync('app/api/produccion/geologia/testigoteca/route.ts','utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};const deps={'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200,headers:opts?.headers})}},
    '@/lib/api/module-access':{MODULE_KEYS:{PROD_GEOLOGIA:'geo'},requireModuleAccess:async()=>allowed?{authorized:true}:{authorized:false,response:{status:403}},getModuleAccessLevel:async()=> 'LEC'},
    '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,organizationId:org,userId:'u',supabase:{from}})},
    '@/lib/geology-ai/testigoteca-input.mjs':input,'@/lib/geology-ai/testigoteca-reported-counts.mjs':helpers};
  runInNewContext(compiled,{exports,require:key=>deps[key]});
  const get=q=>exports.GET({nextUrl:{searchParams:new URLSearchParams({q})}});
  let result=await get('DP 26-17');
  assert.equal(result.status,200);
  assert.deepEqual(Array.from(result.body.holes,h=>h.id),['h1','h2']);
  assert.equal(result.body.boxMatch,null);assert.equal(result.body.inventoryReady,true);assert.equal(result.body.boxEvidence,null);
  assert.ok(calls.some(c=>c[0]==='production_drill_holes'&&c[1]==='ilike'&&c[3]==='%DP 26-17%'));
  assert.ok(!calls.some(c=>c[1]==='box_code'));assert.ok(calls.some(c=>c[1]==='limit'&&c[2]===41));
  assert.ok(calls.filter(c=>c[1]==='organization_id').every(c=>c[2]===org));
  calls.length=0;result=await get('ONP-26.08');assert.equal(result.status,200);assert.deepEqual(Array.from(result.body.holes,h=>h.id),['h4']);
  assert.ok(calls.some(c=>c[1]==='box_code'&&c[2]==='ONP-26.08'));
  result=await get('CX-42');assert.equal(result.body.boxMatch.id,'b1');
  calls.length=0;result=await get('DP_26');assert.deepEqual(Array.from(result.body.holes,h=>h.id),['h6']);
  assert.ok(calls.some(c=>c[1]==='ilike'&&c[3]==='%DP\\_26%'));
  result=await get('DP 99-99');assert.equal(result.status,200);assert.equal(result.body.holes.length,0);assert.equal(result.body.boxMatch,null);
  inventoryError={code:'42P01'};result=await get('DP 26-17');assert.equal(result.status,200);assert.equal(result.body.inventoryReady,false);assert.equal(result.body.boxMatch,null);
  inventoryError={code:'UNKNOWN'};assert.equal((await get('DP 26-17')).status,500);
  calls.length=0;for(const q of ['DP%','DP*','DP,26','DP(26)','DP\\26','DP\n26','A'.repeat(49)])assert.equal((await get(q)).status,400);
  assert.equal(calls.length,0);
  allowed=false;assert.equal((await get('DP 26-17')).status,403);assert.equal(calls.length,0);
});

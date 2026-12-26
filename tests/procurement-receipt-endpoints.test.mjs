import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {receiptQuantityError} from '../lib/procurement/receipt-quantities.mjs';
import {atomicClosePreviewAllowed} from '../lib/maintenance/atomic-close-api.mjs';

// Execute the real route handlers against synthetic authorization and RPC stubs.
const routes = {
 'receipt-inbox': {module:'BODEGA_INVENTARIO',status:200},
 workflow: {module:'FIN_COMPRAS',status:201},
};
const cases = [
 ['missing accepted',{quantity_received:'1',quantity_rejected:'1'},false],
 ['null accepted',{quantity_received:'1',quantity_accepted:null,quantity_rejected:'1'},false],
 ['zero accepted',{quantity_received:'1',quantity_accepted:'0',quantity_rejected:'1'},true],
 ['unsafe numeric quantity',{quantity_received:99999999999999,quantity_accepted:99999999999999,quantity_rejected:0},false],
 ['large exact strings',{quantity_received:'99999999999999.000001',quantity_accepted:'99999999999999.000001',quantity_rejected:'0'},true],
 ['six-decimal split',{quantity_received:1.000001,quantity_accepted:1,quantity_rejected:0.000001},true],
];

for (const [route,{module,status}] of Object.entries(routes)) {
 const src = await readFile(new URL('../app/api/procurement/'+route+'/route.ts',import.meta.url),'utf8');
 const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 function load(allowed,{env={},capability=true,receiptError=null,pending=true}={}) {
  const calls=[], probes=[];
  const exports={};
  const query={
   select:()=>query,
   eq:(key,value)=>{probes.push([key,value]);return query},
   maybeSingle:async()=>({data:{order_origin:'motil_native',human_action_now:pending},error:null}),
  };
  const deps={
   'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
   '@/lib/procurement/receipt-quantities.mjs':{receiptQuantityError},
   '@/lib/maintenance/atomic-close-api.mjs':{atomicClosePreviewAllowed},
   '@/lib/api/module-access': {MODULE_KEYS:{BODEGA_INVENTARIO:'BODEGA_INVENTARIO',FIN_COMPRAS:'FIN_COMPRAS'},
    requireModuleAccess:async(_req,key,write)=>{
     assert.equal(key,module);assert.equal(write,true);
     return allowed?{authorized:true}:{authorized:false,response:Response.json({error:'fixture'}, {status:403})};
    }},
   '@/lib/api/organization-context':{getOrganizationContext:async()=>{
    assert.ok(allowed,'permission failure must not read organization');
    return {ok:true,organizationId:'org-fixture',userId:'user-fixture',supabase:{
     from:(name)=>{assert.equal(name,'procurement_receipt_coverage_v1');return query},
     rpc:async(name,args)=>{calls.push({name,args});if(name==='motil_purchase_receipt_preview_ready_v2')return {data:capability,error:null};if(name==='motil_receive_purchase_order_preview_v2')return {data:'12345678-1234-1234-1234-123456789abc',error:receiptError};return {data:'receipt-fixture',error:null}},
    }};
   }},
   '@/lib/inventory/product-media':{},
  };
  runInNewContext(js,{exports,require:(name)=>{
   assert.ok(Object.hasOwn(deps,name),'unexpected dependency: '+name);
   return deps[name];
  },process:{env},console:{error:(...args)=>assert.fail('route logged unexpected error: '+args.join(' '))}}, {timeout:1000});
  return {post:exports.POST,calls,probes};
 }
 for(const [label,line,valid] of cases) {
  test(route+' / '+label,async()=>{
   const {post,calls,probes}=load(true);
   const payload={action:'receive_purchase_order',purchaseOrderId:'order-fixture',lines:[line]};
   const response=await post(new Request('https://fixture.invalid/receipt',{method:'POST',body:JSON.stringify(payload)}));
   assert.equal(response.status,valid?status:400);
   assert.equal(calls.length,valid?1:0);
   if (route==='receipt-inbox') assert.deepEqual(probes,[['organization_id','org-fixture'],['purchase_order_id','order-fixture']]);
   if(valid) {
    assert.equal(calls[0].name,'receive_purchase_order');
    assert.equal(calls[0].args.p_purchase_order_id,'order-fixture');
    assert.equal(calls[0].args.p_received_by,'user-fixture');
    assert.deepEqual(calls[0].args.p_lines,[line]);
   }
  });
 }
 test(route+' / denied permission never reaches RPC',async()=>{
  const {post,calls,probes}=load(false);
  const response=await post(new Request('https://fixture.invalid/receipt',{method:'POST',body:'{}'}));
  assert.equal(response.status,403);
  assert.deepEqual(calls,[]);
  assert.deepEqual(probes,[]);
 });

 const previewEnv={VERCEL_ENV:'preview',MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED:'true',MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF:'aaaaaaaaaaaaaaaaaaaa',NEXT_PUBLIC_SUPABASE_URL:'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'};
 const receiptPayload={action:'receive_purchase_order',purchaseOrderId:'order-fixture',lines:[{quantity_received:'0.1',quantity_accepted:'0.1',quantity_rejected:'0'}],warehouseCode:'002',requestId:'12345678-1234-1234-1234-123456789abc'};
 async function postPreview(config,patch={}){
  const {post,calls,probes}=load(true,config);
  const result=await post(new Request('https://fixture.invalid/receipt',{method:'POST',body:JSON.stringify({...receiptPayload,...patch})}));
  return {result,calls,probes};
 }
 test(route+' / unverified preview refuses before any organization read or RPC',async()=>{
  for(const env of [{VERCEL_ENV:'preview'},{...previewEnv,NEXT_PUBLIC_SUPABASE_URL:'https://ttlptyheuqeotadtcbaw.supabase.co'}]){
   const {result,calls,probes}=await postPreview({env});
   assert.equal(result.status,503);assert.deepEqual(calls,[]);assert.deepEqual(probes,[]);
  }
 });
 test(route+' / preview requires explicit warehouse and idempotent request id',async()=>{
  for(const patch of [{warehouseCode:''},{requestId:undefined}]){
   const {result,calls}=await postPreview({env:previewEnv},patch);
   assert.equal(result.status,400);assert.deepEqual(calls,[]);
  }
 });
 test(route+' / preview capability false never falls back',async()=>{
  const {result,calls}=await postPreview({env:previewEnv,capability:false});
  assert.equal(result.status,503);assert.deepEqual(calls.map(x=>x.name),['motil_purchase_receipt_preview_ready_v2']);
 });
 test(route+' / verified preview forwards exact receipt to V2 only, including replay after completion',async()=>{
  const {result,calls}=await postPreview({env:previewEnv,pending:false});
  assert.equal(result.status,status);
  assert.deepEqual(calls.map(x=>x.name),['motil_purchase_receipt_preview_ready_v2','motil_receive_purchase_order_preview_v2']);
  assert.equal(calls[1].args.p_warehouse_code,'002');assert.equal(calls[1].args.p_request_id,receiptPayload.requestId);
  assert.equal(calls[1].args.p_organization_id,'org-fixture');assert.equal(calls[1].args.p_received_by,'user-fixture');
 });
 test(route+' / unknown preview response preserves retry instruction, never falls back',async()=>{
  const {result,calls}=await postPreview({env:previewEnv,receiptError:{code:'XX000',message:'fixture unknown'}});
  assert.equal(result.status,503);assert.equal((await result.json()).retryable,true);
  assert.deepEqual(calls.map(x=>x.name),['motil_purchase_receipt_preview_ready_v2','motil_receive_purchase_order_preview_v2']);
 });
}

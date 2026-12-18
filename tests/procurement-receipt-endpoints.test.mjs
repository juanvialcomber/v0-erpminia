import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {receiptQuantityError} from '../lib/procurement/receipt-quantities.mjs';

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
 function load(allowed) {
  const calls=[], probes=[];
  const exports={};
  const query={
   select:()=>query,
   eq:(key,value)=>{probes.push([key,value]);return query},
   maybeSingle:async()=>({data:{order_origin:'motil_native',human_action_now:true},error:null}),
  };
  const deps={
   'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
   '@/lib/procurement/receipt-quantities.mjs':{receiptQuantityError},
   '@/lib/api/module-access': {MODULE_KEYS:{BODEGA_INVENTARIO:'BODEGA_INVENTARIO',FIN_COMPRAS:'FIN_COMPRAS'},
    requireModuleAccess:async(_req,key,write)=>{
     assert.equal(key,module);assert.equal(write,true);
     return allowed?{authorized:true}:{authorized:false,response:Response.json({error:'fixture'}, {status:403})};
    }},
   '@/lib/api/organization-context':{getOrganizationContext:async()=>{
    assert.ok(allowed,'permission failure must not read organization');
    return {ok:true,organizationId:'org-fixture',userId:'user-fixture',supabase:{
     from:(name)=>{assert.equal(name,'procurement_receipt_coverage_v1');return query},
     rpc:async(name,args)=>{calls.push({name,args});return {data:'receipt-fixture',error:null}},
    }};
   }},
   '@/lib/inventory/product-media':{},
  };
  runInNewContext(js,{exports,require:(name)=>{
   assert.ok(Object.hasOwn(deps,name),'unexpected dependency: '+name);
   return deps[name];
  },console:{error:(...args)=>assert.fail('route logged unexpected error: '+args.join(' '))}}, {timeout:1000});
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
}

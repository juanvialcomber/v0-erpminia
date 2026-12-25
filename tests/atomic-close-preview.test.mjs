import test from 'node:test';
import assert from 'node:assert/strict';
import {atomicClosePreviewAllowed,parseAtomicCloseRequest,executeAtomicClose,ATOMIC_CLOSE_RPC,ATOMIC_CLOSE_PREVIEW_READY_RPC,equalEvidenceSignature} from '../lib/maintenance/atomic-close-api.mjs';
import {preparePendingClose,readPendingClose,clearPendingClose,sendPendingClose,scopedAtomicCloseStorage} from '../lib/maintenance/atomic-close-client.mjs';
const org='00000000-0000-0000-0000-000000000101',order='00000000-0000-0000-0000-000000000102',id='00000000-0000-0000-0000-000000000103';
const env={VERCEL_ENV:'preview',MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED:'true',MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF:'abcdefghijklmnopqrst',NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co'};
const body={request_id:id,expected_previous_closure_sequence:0};
const receipt={order_id:order,request_id:id,event_id:7,idempotent:false,actual_duration_hours:1};
const storage=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};};
test('preview requires explicit branch-owned HTTPS project, refuses production and missing config',()=>{
  assert.equal(atomicClosePreviewAllowed(env),true);
  for(const changed of [{VERCEL_ENV:'production'},{MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED:'false'},{MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF:'ttlptyheuqeotadtcbaw',NEXT_PUBLIC_SUPABASE_URL:'https://ttlptyheuqeotadtcbaw.supabase.co'},{NEXT_PUBLIC_SUPABASE_URL:'https://ttlptyheuqeotadtcbaw.supabase.co'},{NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co.evil.test'},{NEXT_PUBLIC_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co/foo'},{SUPABASE_URL:'https://ttlptyheuqeotadtcbaw.supabase.co'},{POSTGRES_URL:'postgresql://postgres@db.ttlptyheuqeotadtcbaw.supabase.co/postgres'}])assert.equal(atomicClosePreviewAllowed({...env,...changed}),false);
  assert.equal(atomicClosePreviewAllowed({}),false);
});
test('request binds order, request and prior cycle; never overwrites displayed evidence',()=>{
  const parsed=parseAtomicCloseRequest(body,org,order);
  assert.deepEqual(parsed,{ok:true,args:{p_organization_id:org,p_work_order_id:order,p_request_id:id,p_expected_previous_closure_sequence:0}});
  for(const input of [null,{}, {...body,root_cause:'stale'}, {...body,actual_duration_hours:99},{...body,expected_previous_closure_sequence:-1},{...body,expected_previous_closure_sequence:1.5},{...body,request_id:'not-a-uuid'}])assert.equal(parseAtomicCloseRequest(input,org,order).ok,false);
  assert.equal(parseAtomicCloseRequest(body,'wrong',order).ok,false);
});
test('readiness failure performs no mutation or fallback',async()=>{
  const calls=[];const result=await executeAtomicClose(async name=>{calls.push(name);return {data:false};},parseAtomicCloseRequest(body,org,order));
  assert.equal(result.status,503);assert.deepEqual(calls,[ATOMIC_CLOSE_PREVIEW_READY_RPC]);
});
test('receipt is authoritative; only one mutation and no post-commit reload',async()=>{
  const calls=[];const result=await executeAtomicClose(async(name,args)=>{calls.push([name,args]);return {data:name===ATOMIC_CLOSE_PREVIEW_READY_RPC?true:receipt};},parseAtomicCloseRequest(body,org,order));
  assert.deepEqual(calls.map(x=>x[0]),[ATOMIC_CLOSE_PREVIEW_READY_RPC,ATOMIC_CLOSE_RPC]);assert.equal(result.status,200);
  assert.equal(result.body.receipt.event_id,'7');assert.equal(result.body.actual_duration_hours,1);
  for(const field of ['mttr','downtime_hours','availability_percentage'])assert.equal(result.body[field],null);
});
test('unknown transport outcome and malformed receipt preserve same retry; known evidence conflict explicit',async()=>{
  const parsed=parseAtomicCloseRequest(body,org,order);
  for(const fn of [async()=>{throw Error('network');},async()=>({data:{...receipt,order_id:org}}),async()=>({error:{code:'PGRST202',message:'missing'}})]){
    const result=await executeAtomicClose(async name=>name===ATOMIC_CLOSE_PREVIEW_READY_RPC?{data:true}:fn(),parsed);
    assert.equal(result.status,503);assert.equal(result.body.retryable,true);
  }
  const conflict=await executeAtomicClose(async name=>name===ATOMIC_CLOSE_PREVIEW_READY_RPC?{data:true}:{error:{code:'55000',message:'CLOSE_FLUID_DECLARATION_STALE'}},parsed);
  assert.equal(conflict.status,409);assert.equal(conflict.body.retryable,false);
});
test('persistent request recovers exact id and cycle after API response loss; blocks another pending OT',async()=>{
  const s=storage(),p=preparePendingClose(s,order,0,()=>id);
  const first=await sendPendingClose(async()=>{throw Error('response lost');},p);assert.equal(first.kind,'uncertain');
  assert.deepEqual(readPendingClose(s),p);
  assert.deepEqual(preparePendingClose(s,order,1,()=>org),p);
  assert.throws(()=>preparePendingClose(s,org,0,()=>id),/Primero/);
  const second=await sendPendingClose(async(url,init)=>{assert.equal(url,'/api/maintenance/work-orders/'+order+'/close');assert.deepEqual(JSON.parse(init.body),body);return {ok:true,status:200,json:async()=>({receipt:{...receipt,idempotent:true}})};},readPendingClose(s));
  assert.equal(second.kind,'confirmed');clearPendingClose(s,p);assert.equal(readPendingClose(s),null);
});
test('evidence signature compares content independent of JSON object key order, not only counts',()=>{
  assert.equal(equalEvidenceSignature({usages:[{id:'u',liters:1}],waste:[]},{waste:[],usages:[{liters:1,id:'u'}]}),true);
  assert.equal(equalEvidenceSignature({usages:[{id:'u',liters:1}]},{usages:[{id:'v',liters:1}]}),false);
});

test('a pending closure is segregated per tenant and signed-in profile on a shared browser',()=>{
  const base=storage(),first=scopedAtomicCloseStorage(base,org+':'+order),second=scopedAtomicCloseStorage(base,org+':'+id);
  preparePendingClose(first,order,0,()=>id);
  assert.equal(readPendingClose(second),null);
  assert.equal(readPendingClose(first).requestId,id);
});

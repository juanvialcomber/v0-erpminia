import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import typescript from 'typescript';
import { createVoucherAttemptGuard, voucherAttemptOutcome } from '../lib/bodega/voucher-attempt.mjs';
import { voucherInput, uuid } from '../lib/bodega/voucher-input.mjs';
import { parseVoucherQrLink } from '../lib/bodega/voucher-qr-link.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const original={voucherId:id(1),lineId:id(2),qrReference:id(3),receiverId:id(4),physicalConfirmed:true,quantity:'1'};
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
function compile(path,modules={},globals={}){
 const output=typescript.transpileModule(read(path),{compilerOptions:{target:typescript.ScriptTarget.ES2022,module:typescript.ModuleKind.CommonJS,jsx:typescript.JsxEmit.ReactJSX,esModuleInterop:true},fileName:path,reportDiagnostics:true});
 assert.equal(output.diagnostics?.filter(d=>d.category===typescript.DiagnosticCategory.Error).length??0,0);
 const module={exports:{}};
 runInNewContext(output.outputText,{module,exports:module.exports,console,...globals,require(name){if(!(name in modules))throw Error('Unexpected import '+name);return modules[name]}});
 return module.exports;
}
test('double click and distinct payload concurrent cannot start another command; partial delivery remains possible',()=>{
 let sequence=10;const g=createVoucherAttemptGuard(()=>id(sequence++));
 const first=g.begin('deliver',original);assert.equal(first.ok,true);
 assert.equal(g.begin('deliver',original).reason,'busy');
 assert.equal(g.begin('deliver',{...original,quantity:'2'}).reason,'busy');
 assert.equal(g.begin('cancel',{voucherId:original.voucherId}).reason,'busy');
 g.finish('committed');
 const partial=g.begin('deliver',{...original,quantity:'2'});assert.equal(partial.ok,true);assert.notEqual(partial.attempt.requestId,first.attempt.requestId);
 g.finish('rejected');assert.equal(g.pending(),null);
});
test('lost network response retains immutable exact UUID and payload until a matching commit receipt',()=>{
 let sequence=20;const g=createVoucherAttemptGuard(()=>id(sequence++));
 const input={...original};const first=g.begin('deliver',input).attempt;input.quantity='999';
 g.finish('uncertain');assert.equal(g.pending().payload.quantity,'1');
 assert.equal(g.begin('deliver',input).reason,'uncertain');
 const retry=g.begin('deliver',g.pending().payload);assert.equal(retry.attempt.requestId,first.requestId);
 g.finish('rejected'); // a later rejection cannot prove the initial timeout never committed
 assert.equal(g.pending().requestId,first.requestId);
 const again=g.begin('deliver',g.pending().payload).attempt;
 assert.equal(voucherAttemptOutcome({ok:true,status:200},{voucher:{id:original.voucherId},outcome:'committed',requestId:id(99)},again),'uncertain');
 assert.equal(voucherAttemptOutcome({ok:true,status:200},{voucher:{id:id(99)},outcome:'committed',requestId:first.requestId},again),'uncertain');
 assert.equal(voucherAttemptOutcome({ok:true,status:200},{voucher:{id:original.voucherId},outcome:'committed',requestId:first.requestId},again),'committed');
 g.finish('committed');assert.equal(g.pending(),null);
 assert.equal(g.begin('approve',{voucherId:id(5)}).ok,true);
});
test('only explicit server rejection is final; 5xx, generic errors, invalid JSON never clear an uncertain attempt',()=>{
 const a=createVoucherAttemptGuard(()=>id(10)).begin('deliver',original).attempt;
 for(const [response,payload] of [
  [{ok:false,status:503},{error:'timeout',outcome:'rejected'}],
  [{ok:false,status:409},{error:'unknown'}],
  [{ok:false,status:409},{error:'conflict',outcome:'uncertain'}],
  [{ok:true,status:200},null],
  [{ok:true,status:200},{voucher:{id:original.voucherId}}],
 ])assert.equal(voucherAttemptOutcome(response,payload,a),'uncertain');
 assert.equal(voucherAttemptOutcome({ok:false,status:409},{error:'insufficient available',outcome:'rejected'},a),'rejected');
});
function routeCase({denied=false,error=null,data={id:original.voucherId}}={}){
 const calls=[];
 const NextResponse={json:(body,opts={})=>({body,status:opts.status||200,json:async()=>body})};
 const modules={
 'next/server':{NextResponse},
 '@/lib/bodega/voucher-context':{voucherContext:async()=>denied?{ok:false,response:NextResponse.json({error:'denied'},{status:403})}:{ok:true,context:{organizationId:id(60),userId:id(61),supabase:{rpc:async(name,params)=>{calls.push({name,params});return {data,error}}}},access:{},settings:{}}},
 '@/lib/bodega/read-voucher-movement-evidence':{},'@/lib/bodega/voucher-work-order-evidence.mjs':{},'@/lib/bodega/voucher-queue.mjs':{},'@/lib/bodega/pending-deliveries.mjs':{},
 '@/lib/bodega/voucher-input.mjs':{voucherInput,uuid},
 };
 const {POST}=compile('app/api/bodega/vales/route.ts',modules);
 return {calls,send:(payload={...original,requestId:id(62)})=>POST({json:async()=>({action:'deliver',payload})})};
}
test('actual POST route returns matching commit receipt only after the authorized writer',async()=>{
 const c=routeCase();const r=await c.send();
 assert.equal(r.status,200);assert.equal(r.body.outcome,'committed');assert.equal(r.body.requestId,id(62));
 assert.equal(c.calls.length,1);assert.equal(c.calls[0].name,'warehouse_voucher_command_v1');assert.equal(c.calls[0].params.p_org,id(60));assert.equal(c.calls[0].params.p_actor,id(61));assert.equal(c.calls[0].params.p_payload.qrReference,original.qrReference);
 const no=routeCase({denied:true});const denied=await no.send();assert.equal(denied.status,403);assert.equal(denied.body.outcome,'rejected');assert.equal(no.calls.length,0);
 const malformed=routeCase();const invalid=await malformed.send({...original,requestId:id(62),physicalConfirmed:false});assert.equal(invalid.status,400);assert.equal(invalid.body.outcome,'rejected');assert.equal(malformed.calls.length,0);
});
test('actual POST distinguishes SQL rollback from unknown transport outcome and idempotency conflict',async()=>{
 const rejected=await routeCase({error:{code:'P0001',message:'insufficient_available'}}).send();
 assert.equal(rejected.status,409);assert.equal(rejected.body.outcome,'rejected');
 for(const error of [{code:'08006',message:'transport lost'},{code:'P0001',message:'idempotency_conflict'},{message:'insufficient_available'}]){
  const r=await routeCase({error}).send();assert.equal(r.body.outcome,'uncertain');
 }
 const invalid=await routeCase({data:null}).send();assert.equal(invalid.status,503);assert.equal(invalid.body.outcome,'uncertain');
});

const jsx=(type,props)=>({type,props});
function nodes(tree){const result=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(n?.props){result.push(n);walk(n.props.children)}}walk(tree);return result}
const label=n=>Array.isArray(n)?n.map(label).join(''):n?.props?label(n.props.children):typeof n==='number'||typeof n==='string'?String(n):'';
function formFixture({failRefresh=false}={}){
 let states=[],refs=[],cursor=0,refCursor=0,sequence=100,attempts=[],pending=[],refreshes=0;
 const pendingVoucher={id:id(1),folio:1,status:'pending',requested_by:id(2),receiver_id:id(3),work_order_id:id(4),reason:'Synthetic',expires_at:'2099-01-01',created_at:'2026-01-01',qr_reference:id(5),warehouse_consumption_voucher_lines:[]};
 const data={checkedAt:'2026-12-01T10:00Z',rows:[pendingVoucher],users:[],warehouses:[],orders:[],requesters:[],actorId:id(8),access:{can_request:true,can_approve:true,can_deliver:true},settings:{deliveries_enabled:true}};
 const primitive=new Proxy({}, {get:(_,key)=>String(key)});
 const modules={
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  react:{useEffect(){},useState(v){const i=cursor++;if(i>=states.length)states[i]=v;return [states[i],next=>{states[i]=typeof next==='function'?next(states[i]):next}]},useRef(v){const i=refCursor++;if(!refs[i])refs[i]={current:v};return refs[i]}},
  swr:{__esModule:true,default:()=>({data,mutate:async()=>{refreshes++;if(failRefresh&&refreshes===1)throw Error('refresh unavailable');return data}})},
  '@/lib/bodega/voucher-attempt.mjs':{createVoucherAttemptGuard,voucherAttemptOutcome},
  '@/lib/bodega/voucher-quantity.mjs':{checkVoucherDeliveryQuantity:()=> 'valid',voucherLineProgress:()=>null},
  '@/lib/bodega/voucher-queue.mjs':{parseVoucherFolio:()=>null,voucherIsExpired:()=>false},
  '@/lib/bodega/voucher-qr-link.mjs':{parseVoucherQrLink},
  '@/components/bodega/voucher-qr-scanner':{VoucherQrScanner:()=>null},
  '@/components/ui/button':primitive,'@/components/ui/input':primitive,'@/components/ui/label':primitive,
 };
 const globals={
  crypto:{randomUUID:()=>id(sequence++)},
  FormData:class{get(name){return name==='reason'?'Motivo sintético':null}},
  fetch:async (url,options)=>{assert.equal(url,'/api/bodega/vales');assert.equal(options.method,'POST');const body=JSON.parse(options.body);attempts.push(body);return new Promise((resolve,reject)=>pending.push({resolve,reject}));},
 };
 const {default:Page}=compile('app/dashboard/bodega/vales/page.tsx',modules,globals);
 return {draw(){cursor=0;refCursor=0;return Page()},attempts,pending,get refreshes(){return refreshes}};
}
test('actual Vales UI double-submit and changed action cannot issue concurrent or uncertain requests',async()=>{
 const f=formFixture();let tree=f.draw();
 const decision=()=>nodes(tree).find(n=>n.type==='form'&&label(n).includes('Aprobar')&&label(n).includes('Rechazar'));
 const event=action=>({preventDefault(){},currentTarget:{},nativeEvent:{submitter:{getAttribute:()=>action}}});
 decision().props.onSubmit(event('approve'));decision().props.onSubmit(event('approve'));decision().props.onSubmit(event('reject'));
 assert.equal(f.attempts.length,1);
 const original=f.attempts[0];f.pending.shift().reject(Error('network lost'));
 await new Promise(resolve=>setImmediate(resolve));tree=f.draw();
 assert.match(label(tree),/Hay una acción sin resultado confirmado/);
 decision().props.onSubmit(event('reject'));assert.equal(f.attempts.length,1);
 const retry=nodes(tree).find(n=>n.type==='Button'&&label(n)==='Reintentar intento anterior');
 assert.ok(retry);retry.props.onClick();assert.equal(f.attempts.length,2);assert.deepEqual(f.attempts[1],original);
 f.pending.shift().resolve({ok:true,status:200,json:async()=>({voucher:{id:original.payload.voucherId},outcome:'committed',requestId:original.payload.requestId})});
 await new Promise(resolve=>setImmediate(resolve));tree=f.draw();assert.doesNotMatch(label(tree),/Hay una acción sin resultado confirmado/);
 assert.equal(f.refreshes,1);decision().props.onSubmit(event('reject'));assert.equal(f.attempts.length,3);assert.notEqual(f.attempts[2].payload.requestId,original.payload.requestId);
 f.pending.shift().resolve({ok:false,status:409,json:async()=>({error:'invalid state',outcome:'rejected'})});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(f.refreshes,1);
});

test('confirmed write with failed list refresh cannot start a stale second command until readback succeeds',async()=>{
 const f=formFixture({failRefresh:true});let tree=f.draw();
 const decision=()=>nodes(tree).find(n=>n.type==='form'&&label(n).includes('Aprobar')&&label(n).includes('Rechazar'));
 const event={preventDefault(){},currentTarget:{},nativeEvent:{submitter:{getAttribute:()=>'approve'}}};
 decision().props.onSubmit(event);const first=f.attempts[0];
 f.pending.shift().resolve({ok:true,status:200,json:async()=>({voucher:{id:first.payload.voucherId},outcome:'committed',requestId:first.payload.requestId})});
 await new Promise(resolve=>setImmediate(resolve));tree=f.draw();
 assert.match(label(tree),/La acción quedó confirmada/);assert.doesNotMatch(label(tree),/Hay una acción sin resultado confirmado/);
 decision().props.onSubmit(event);assert.equal(f.attempts.length,1);
 const refresh=nodes(tree).find(n=>n.type==='Button'&&label(n)==='Actualizar lista');assert.ok(refresh);refresh.props.onClick();
 await new Promise(resolve=>setImmediate(resolve));tree=f.draw();assert.doesNotMatch(label(tree),/La acción quedó confirmada/);
 decision().props.onSubmit(event);assert.equal(f.attempts.length,2);assert.notEqual(f.attempts[1].payload.requestId,first.payload.requestId);
 f.pending.shift().resolve({ok:false,status:409,json:async()=>({error:'already approved',outcome:'rejected'})});
 await new Promise(resolve=>setImmediate(resolve));
});

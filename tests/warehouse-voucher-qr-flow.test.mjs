import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import typescript from 'typescript';
import QRCode from 'qrcode';
import { uuid, voucherInput } from '../lib/bodega/voucher-input.mjs';
import { parseVoucherFolio } from '../lib/bodega/voucher-queue.mjs';

const require=createRequire(import.meta.url);
const formatInfo=require('qrcode/lib/core/format-info');
const maskPattern=require('qrcode/lib/core/mask-pattern');
const utils=require('qrcode/lib/core/utils');
const ec=require('qrcode/lib/core/error-correction-code');
const medium=require('qrcode/lib/core/error-correction-level').M;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [org,actor,other,warehouse,voucher,token,ot,product,line,stock,count]=[1,2,3,4,5,6,7,8,9,10,11].map(id);
const origin='https://www.motil.app';
class ResponseMock{
 constructor(body,opts={}){this.body=body;this.status=opts.status||200;this.headers=opts.headers||{};}
 static json(body,opts){return new ResponseMock(body,opts)}
}
function compile(path,modules){
 const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const output=typescript.transpileModule(source,{compilerOptions:{target:typescript.ScriptTarget.ES2022,module:typescript.ModuleKind.CommonJS,esModuleInterop:true}});
 const module={exports:{}};
 runInNewContext(output.outputText,{module,exports:module.exports,console,URL,require(name){if(!(name in modules))throw Error('Unexpected module '+name);return modules[name]}});
 return module.exports;
}
function fixture({role='requester',status='approved',expired=false,owner=actor,laudusState='aligned',onHand=5,bookQty=5}={}){
 const calls=[], queried=[];
 const row={id:voucher,organization_id:org,requested_by:owner,warehouse_id:warehouse,work_order_id:ot,status,expires_at:expired?'2000-01-01T00:00:00Z':'2099-01-01T00:00:00Z',qr_reference:token,warehouse_consumption_voucher_lines:[{id:line,canonical_product_id:product,quantity_exact:'1',delivered_exact:'0'}]};
 const tables={
  warehouse_consumption_vouchers:[row],profiles:[],warehouses:[{id:warehouse,organization_id:org,code:'002'}],maintenance_work_orders:[],warehouse_voucher_access:[],
  warehouse_voucher_stock_reconciliation_queue:[],
  bodega_inventory_operational_service_v1:[{organization_id:org,canonical_product_id:product,reconciliation_state:laudusState}],
  warehouse_stock:[{id:stock,organization_id:org,warehouse_id:warehouse,canonical_product_id:product,quantity_on_hand:onHand,quantity_reserved:0}],
  bodega_motil_movement_book_v1:[{stock_id:stock,movement_kind:'opening',quantity_delta:bookQty,posting_state:'posted'}],
  warehouse_voucher_stock_activation:[{stock_id:stock,count_id:count}],
  bodega_motil_stock_count_reviews_v1:[{count_id:count,organization_id:org,decision:'approved_for_opening'}],
 };
 const db={from(table){
  queried.push(table);
  let rows=tables[table]||[],filters=[];
  const result=()=>({data:rows,error:null});
  const q={select(){return q},eq(k,v){calls.push([table,k,v]);filters.push([k,v]);rows=rows.filter(r=>!(k in r)||r[k]===v);return q},in(k,values){rows=rows.filter(r=>!(k in r)||values.includes(r[k]));return q},order(){return q},limit(){return q},not(){return q},gt(){return q},or(){return q},maybeSingle(){const r=result();return Promise.resolve({...r,data:r.data[0]||null})},then(ok,fail){return Promise.resolve(result()).then(ok,fail)}};
  return q;
 }};
 const gate=role==='denied'?{ok:false,response:new ResponseMock({error:'denied'},{status:403})}:{ok:true,context:{organizationId:org,userId:actor,supabase:db},access:{can_request:role==='requester',can_approve:role==='approver',can_deliver:role==='deliver'},settings:{deliveries_enabled:true}};
 const base={'next/server':{NextResponse:ResponseMock},'@/lib/bodega/voucher-context':{voucherContext:async()=>gate},'@/lib/bodega/voucher-input.mjs':{uuid,voucherInput}};
 const qr=compile('app/api/bodega/vales/qr/route.ts',{...base,qrcode:QRCode});
 const main=compile('app/api/bodega/vales/route.ts',{...base,'@/lib/bodega/read-voucher-movement-evidence':{},'@/lib/bodega/voucher-work-order-evidence.mjs':{},'@/lib/bodega/voucher-queue.mjs':{parseVoucherFolio},'@/lib/bodega/pending-deliveries.mjs':{}});
 const request=url=>({nextUrl:new URL(url,origin)});
 return {calls,queried,qr:(value=voucher)=>qr.GET(request('/api/bodega/vales/qr?id='+value)),open:reference=>main.GET(request('/api/bodega/vales?qr='+reference))};
}
// Decode the noiseless SVG modules from the actual QR route response. No
// external scanner/network: extract dark modules, read format mask and
// unmask/deinterleave QR data codewords, then decode numeric/alphanumeric/byte.
function decodeSvg(svg){
 const side=Number(svg.match(/viewBox="0 0 (\d+) \d+"/)?.[1]);
 const size=side-8,version=(size-17)/4;
 assert.ok(Number.isInteger(version)&&version>=1&&version<=9);
 const path=svg.match(/<path stroke="#000000" d="([^"]+)"/)?.[1];assert.ok(path);
 const matrix=new Uint8Array(size*size);
 let x=0,y=0;
 for(const m of path.matchAll(/M(\d+) (\d+)\.5|m(\d+) 0|h(\d+)/g)){
  if(m[1]){x=Number(m[1])-4;y=Number(m[2])-4;}
  else if(m[3])x+=Number(m[3]);
  else if(m[4]){for(let i=0;i<Number(m[4]);i++){assert.ok(x>=0&&x<size&&y>=0&&y<size);matrix[y*size+x++]=1;}}
 }
 let format=0;
 for(let i=0;i<15;i++){const row=i<6?i:i<8?i+1:size-15+i;format|=matrix[row*size+8]<<i}
 const mask=Array.from({length:8},(_,i)=>i).find(i=>formatInfo.getEncodedBits(medium,i)===format);assert.notEqual(mask,undefined);
 const template=QRCode.create('X',{version,errorCorrectionLevel:'M',maskPattern:mask}).modules;
 template.data.set(matrix);maskPattern.applyMask(mask,template);
 const bits=[];let row=size-1,inc=-1;
 for(let col=size-1;col>0;col-=2){if(col===6)col--;while(true){for(let c=0;c<2;c++)if(!template.isReserved(row,col-c))bits.push(template.get(row,col-c));row+=inc;if(row<0||row>=size){row-=inc;inc=-inc;break}}}
 const total=utils.getSymbolTotalCodewords(version),error=ec.getTotalCodewordsCount(version,medium),blockCount=ec.getBlocksCount(version,medium),data=total-error;
 const bytes=Array.from({length:total},(_,i)=>bits.slice(i*8,i*8+8).reduce((v,b)=>(v<<1)|b,0));
 const large=total%blockCount,small=blockCount-large,length=Math.floor(data/blockCount);
 const blocks=Array.from({length:blockCount},(_,i)=>Array(length+(i>=small?1:0)).fill(0));
 let offset=0;for(let i=0;i<=length;i++)for(const block of blocks)if(i<block.length)block[i]=bytes[offset++];
 const payload=blocks.flat();let position=0;
 const get=n=>{assert.ok(position+n<=payload.length*8);let v=0;for(let i=0;i<n;i++,position++)v=(v<<1)|((payload[position>>3]>>(7-position%8))&1);return v};
 const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';let result='';
 for(;;){const mode=get(4);if(!mode)break;
  if(mode===1){let n=get(10);while(n>=3){result+=String(get(10)).padStart(3,'0');n-=3}if(n)result+=String(get(n===2?7:4)).padStart(n,'0');}
  else if(mode===2){let n=get(9);while(n>=2){const v=get(11);result+=alphabet[Math.floor(v/45)]+alphabet[v%45];n-=2}if(n)result+=alphabet[get(6)]}
  else if(mode===4){const n=get(8);result+=Buffer.from(Array.from({length:n},()=>get(8))).toString('utf8')}
  else throw Error('Unexpected QR mode '+mode);
 }
 return result;
}
test('real QR SVG decodes to opaque canonical origin and exact voucher; legacy fallback is not native pilot',async()=>{
 for(const role of ['requester','approver','deliver']){
  const f=fixture({role});const r=await f.qr();assert.equal(r.status,200);assert.equal(r.headers['Cache-Control'],'private, no-store');assert.equal(r.headers['Content-Type'],'image/svg+xml');
  const target=new URL(decodeSvg(r.body));assert.equal(target.origin,origin);assert.equal(target.pathname,'/dashboard/bodega/vales');assert.deepEqual([...target.searchParams.keys()],['qr']);assert.equal(target.searchParams.get('qr'),token);
  const opened=await f.open(target.searchParams.get('qr'));assert.equal(opened.status,200);assert.equal(opened.body.rows.length,1);assert.equal(opened.body.rows[0].id,voucher);assert.equal(opened.body.rows[0].work_order_id,ot);
  const selected=opened.body.rows[0].warehouse_consumption_voucher_lines[0];assert.equal(selected.stockReconciled,true);assert.equal(selected.nativeStockState,'active');
 }
});
test('QR requires authorized exact approved-unexpired voucher; wrong requester and unknown refs do not open',async()=>{
 for(const [opts,status] of [[{role:'denied'},403],[{status:'pending'},409],[{expired:true},409],[{owner:other},409]])assert.equal((await fixture(opts).qr()).status,status);
 assert.equal((await fixture().qr('invalid')).status,400);
 const wrong=fixture({owner:other});assert.equal((await wrong.open(token)).body.rows.length,0);
 assert.equal((await fixture().open(id(90))).body.rows.length,0);
 assert.equal((await fixture().open('invalid')).status,400);
 assert.equal((await fixture({role:'denied'}).open(token)).status,403);
});

test('MOTIL-first voucher list status follows book consistency even when Laudus is not aligned, blocks on drift and never queries legacy pilot view', async () => {
 const routeSrc=readFileSync('app/api/bodega/vales/route.ts','utf8');
 assert.match(routeSrc, /motil_book_out_of_sync:/);
 for (const laudusState of ['missing_in_motil','quantity_mismatch']) {
  const f=fixture({laudusState});
  const opened=await f.open(token);
  assert.equal(opened.status,200);
  const l=opened.body.rows[0].warehouse_consumption_voucher_lines[0];
  assert.equal(l.stockReconciled,true);assert.equal(l.nativeStockState,'active');
  assert.equal(f.queried.includes('motil_central_voucher_pilot_status_v1'),false);
 }
 const drift=fixture({onHand:5,bookQty:4});
 const dl= (await drift.open(token)).body.rows[0].warehouse_consumption_voucher_lines[0];
 assert.equal(dl.stockReconciled,false);assert.equal(dl.nativeStockState,'blocked');
});

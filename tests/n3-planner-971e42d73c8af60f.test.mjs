import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
const deps=createRequire(import.meta.url==='file:///tmp/n3-runner.mjs'?'/tmp/n3-motil-deps/package.json':import.meta.url);
const React=deps('react'), {renderToStaticMarkup}=deps('react-dom/server'), ts=deps('typescript'), jsx=deps('react/jsx-runtime');
const src=readFileSync(process.env.N3_PLANNER_BASELINE==='1'?new URL("file:///tmp/n3-preflight/base/components/procurement/order-receipt-evidence.tsx"):new URL("../components/procurement/order-receipt-evidence.tsx",import.meta.url),'utf8');
const code=ts.transpileModule(src,{compilerOptions:{esModuleInterop:true,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2017}}).outputText;
const order='123';const data={state:'partial',orderNumber:'123-ABC',receiptTotal:1,receipts:[{id:'r',receipt_number:'R1',received_at:'2026-12-21T10:00:00Z'}]};
function draw(fixture){const exports={};let key;let retried;let click;
const jsRuntime={...jsx,jsx:(tag,props,k)=>{if(tag==='button'&&typeof props.onClick==='function')click=props.onClick;return jsx.jsx(tag,props,k)}};
const stubs={'react':React,'react/jsx-runtime':jsRuntime,'next/link':({children})=>React.createElement('a',{},children),'swr':k=>{key=k;return {...fixture,mutate:async()=>{retried=key;}}},'lucide-react':{ArrowRight:()=>null,PackageCheck:()=>null},'@/lib/procurement/order-receipt-evidence.mjs':{isCanonicalPurchaseId:x=>x===order}};
runInNewContext(code,{exports,require:id=>stubs[id],Intl,Date},{timeout:1000});
const html=renderToStaticMarkup(React.createElement(exports.OrderReceiptEvidence,{orderId:order,showPurchaseLink:true}));return {html,key,retry:()=>{assert.equal(typeof click,'function');click();return retried;}};}
test('case 1',()=>{const {html,key}=draw({data});assert.match(html,/123-ABC/);assert.match(html,/Abrir respaldo en Compras/);assert.equal(key,'/api/procurement/order-receipt-evidence?orden=123');});
test('case 2',()=>{const {html}=draw({data:{...data,state:'not_linked',receiptTotal:0,receipts:[]}});assert.match(html,/Sin recepción vinculada/);assert.doesNotMatch(html,/No fue posible verificar/);});
test('case 3',()=>{const {html}=draw({data,error:new Error('HTTP 503')});assert.match(html,/No fue posible verificar/);assert.doesNotMatch(html,/123-ABC|Abrir respaldo en Compras/);});
test('case 4',()=>{const {html,key,retry}=draw({data,error:new Error('HTTP 503')});assert.match(html,/Reintentar recepción/);assert.equal(retry(),key);});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const path=process.env.MOTIL_DISPATCH_SOURCE??'components/production/whatsapp-operational-updates.tsx';
const compiled=ts.transpileModule(readFileSync(path,'utf8'),{fileName:path,reportDiagnostics:true,compilerOptions:{
 target:ts.ScriptTarget.ES2015,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
assert.deepEqual(compiled.diagnostics,[]);
const children=node=>Array.isArray(node)?node.flatMap(children):node&&typeof node==='object'?[node,...children(node.props?.children)]:[];
const words=node=>Array.isArray(node)?node.map(words).join(''):node&&typeof node==='object'?words(node.props?.children):typeof node==='string'||typeof node==='number'?String(node):'';
function view({limit=false,restricted=false,observations=0,error=false}={}){
 const jsx=(type,props)=>({type,props});
 const data={dailySummary:{date:'2026-12-19',observations,reports:observations?2:0,pending:0,categories:[]},
  sourceLimitReached:limit,scopeLimited:restricted,canViewEvidence:false,latestReportedAt:null,mailSummary:null};
 const stubs={
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'next/link':'a','lucide-react':{ChevronDown:'icon'},
  'swr':()=>({data,error:error?Error('Synthetic fetch failure'):null,isLoading:false,mutate(){}}),
  '@/components/ui/button':{Button:'button'},'@/components/maintenance/recovery-commitments':{RecoveryCommitments:'aside'},
 };
 const exports={};
 runInNewContext(compiled.outputText,{exports,require(name){assert.ok(Object.hasOwn(stubs,name),name);return stubs[name];}}, {timeout:1500});
 const root=exports.WhatsappOperationalUpdates({mode:'dispatch'});
 return {text:words(root),nodes:children(root)};
}
test('dispatch with observations shows the Chile date and describes reports, not certified dispatches',()=>{
 const ui=view({observations:3});
 assert.match(ui.text,/19-12-2026/);
 assert.match(ui.text,/2 reportes con novedades/);
 assert.match(ui.text,/no certifica la ejecución/);
});
test('a complete empty day can say there are no classified updates',()=>{
 assert.match(view().text,/Sin novedades clasificadas hoy/i);
});
test('a truncated empty feed cannot claim that there were no updates',()=>{
 const ui=view({limit:true});
 assert.match(ui.text,/cobertura.*(?:no exhaustiva|incompleta)|(?:no exhaustiva|incompleta).*cobertura/i);
 assert.doesNotMatch(ui.text,/Sin novedades clasificadas hoy/i);
});
test('a fetch failure does not show an empty-state or evidence links',()=>{
 const ui=view({error:true});
 assert.ok(ui.nodes.some(x=>x.props?.role==='alert'));
 assert.doesNotMatch(ui.text,/Sin novedades clasificadas hoy/i);
 assert.ok(!ui.nodes.some(x=>x.type==='a'));
});
test('restricted scope does not expose source details or an absence statement',()=>{
 const ui=view({restricted:true,limit:true});
 assert.match(ui.text,/reportes de tu faena/i);
 assert.doesNotMatch(ui.text,/Sin novedades clasificadas hoy|Ver respaldo de mensajería/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(process.env.N3_PLANNER_BASELINE==='1'?new URL("file:///tmp/n3-preflight/base/components/production/whatsapp-operational-updates.tsx"):new URL("../components/production/whatsapp-operational-updates.tsx",import.meta.url),'utf8');
const forms=["<> {(mode==='dispatch'&&data.sourceLimitReached)?\"Cobertura incompleta; no se puede confirmar que no haya novedades.\":\"Sin novedades clasificadas hoy.\"} </>","<> {(data.sourceLimitReached&&mode==='dispatch')?\"Cobertura incompleta; no se puede confirmar que no haya novedades.\":\"Sin novedades clasificadas hoy.\"} </>","<> {(mode==='dispatch'&&data.sourceLimitReached===true)?\"Cobertura incompleta; no se puede confirmar que no haya novedades.\":\"Sin novedades clasificadas hoy.\"} </>","<> {(data.sourceLimitReached===true&&mode==='dispatch')?\"Cobertura incompleta; no se puede confirmar que no haya novedades.\":\"Sin novedades clasificadas hoy.\"} </>"];
test('case 1',()=>{assert.ok(s.includes('date(summary.date)'));assert.ok(s.includes('count(summary.reports)'));assert.match(s,/no certifica la ejecución/);});
test('case 2',()=>assert.match(s,/Sin novedades clasificadas hoy[.]/));
test('case 3',()=>{assert.equal(forms.filter(x=>s.includes(x)).length,1);assert.ok(!s.includes("<>Sin novedades clasificadas hoy.</>"));});
test('case 4',()=>{assert.ok(s.includes('role="alert"'));assert.ok(s.includes('!error&&summary'));});
test('case 5',()=>{assert.ok(s.includes('!data.scopeLimited'));assert.ok(s.includes('!recoveryOnly&&data.canViewEvidence'));});

import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function scopedDispatch(limit) {
 const jsx=(type,props)=>({type,props});
 const renderText=node=>Array.isArray(node)?node.map(renderText).join(''):
  node&&typeof node==='object'?renderText(node.props?.children):
  typeof node==='string'||typeof node==='number'?String(node):'';
 const data={dailySummary:{date:'2026-12-19',observations:0,reports:0,pending:0,categories:[]},
  sourceLimitReached:limit,scopeLimited:true,canViewEvidence:false,latestReportedAt:null,mailSummary:null};
 const imports={
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},'next/link':'a','lucide-react':{ChevronDown:'icon'},
  'swr':()=>({data,error:null,isLoading:false,mutate(){}}),
  '@/components/ui/button':{Button:'button'},
  '@/components/maintenance/recovery-commitments':{RecoveryCommitments:'aside'},
 };
 const out={};
 const compiled=ts.transpileModule(s,{fileName:'source.tsx',reportDiagnostics:true,compilerOptions:{
  target:ts.ScriptTarget.ES2015,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,
 }});
 assert.deepEqual(compiled.diagnostics,[]);
 runInNewContext(compiled.outputText,{exports:out,require(name){
  assert.ok(Object.hasOwn(imports,name),name);return imports[name];}},{timeout:1500});
 return renderText(out.WhatsappOperationalUpdates({mode:'dispatch'}));
}
test('case 6',()=>{
 const text=scopedDispatch(true);
 assert.match(text,/Cobertura incompleta de los reportes de tu faena/);
 assert.doesNotMatch(text,/Sin novedades clasificadas hoy|Ver respaldo de mensajería|Última novedad/);
});
test('case 7',()=>{
 assert.doesNotMatch(scopedDispatch(false),/Cobertura incompleta|Sin novedades clasificadas hoy/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const next = { NextResponse: { json(body, options={}) { return { body, status:options.status??200 }; } } };
function load(file, imports) {
  const parsed=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
  assert.equal(parsed.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,file);
  const module={exports:{}};
  vm.runInNewContext(parsed.outputText,{module,exports:module.exports,require(name){assert.ok(Object.hasOwn(imports,name), name);return imports[name];},console,Date,URL,Buffer});
  return module.exports;
}
function makeFixture(level,role='viewer') {
  const isAuthenticated=level!=='anonymous';
  const user={id:'qa-user',organization_id:'qa-org'};
  const auth=load('lib/api/module-access.ts',{
    'next/server':next,
    '@/lib/api/auth-session':{resolveAuthContext:async()=>isAuthenticated?{user,role,organizationId:'qa-org'}:null},
    '@/lib/supabase-server':{getSupabaseServerClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{cargo_id:'qa-cargo',cargos:{name:'QA',role_matrix:[{module_key:'sos_medio_ambiente',access_level:level}]}}})})})})})}
  });
  let calls=0;
  const route=load('app/api/sostenibilidad/medio-ambiente/route.ts',{
    'next/server':next,
    '@/lib/api/module-access':auth,
    '@/lib/api/sostenibilidad-mvp':{getSustainabilityContext:async()=>{calls++; return {ok:false,response:{status:299,body:'reached fixture boundary without writing'}};}},
    '@/lib/xlsx':{},
  });
  return {route, calls:()=>calls};
}
for(const [level,role,expectRead,expectWrite] of [
  ['anonymous','viewer',401,401], ['SR','viewer',403,403], ['LEC','viewer',299,403], ['ED','viewer',299,299], ['SR','admin',299,299]
]) test(`real handler authorizations ${level}/${role} before mock data boundary`,async()=>{
  const fixture=makeFixture(level,role);
  for(const [method,expected] of [['GET',expectRead],['POST',expectWrite],['DELETE',expectWrite]]) {
    const before=fixture.calls();
    const result=await fixture.route[method]({});
    assert.equal(result.status,expected);
    assert.equal(fixture.calls()-before,expected===299?1:0);
  }
});

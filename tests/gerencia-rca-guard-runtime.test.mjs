import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const next={NextResponse:{json(body,options={}){return {body,status:options.status??200}}}};
function load(file,imports){
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
  assert.equal(code.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
  const module={exports:{}};
  vm.runInNewContext(code.outputText,{module,exports:module.exports,require(name){assert.ok(Object.hasOwn(imports,name), name);return imports[name]},console,Date,URL,Buffer,File});
  return module.exports;
}
function fixture(level, role='viewer'){
  const calls=[];const user={id:'qa-profile',organization_id:'qa-org'};
  const auth=load('lib/api/module-access.ts',{
    'next/server':next,
    '@/lib/api/auth-session':{resolveAuthContext:async()=>level==='anonymous'?null:{user,role,organizationId:'qa-org'}},
    '@/lib/supabase-server':{getSupabaseServerClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{cargo_id:'cargo',cargos:{name:'QA',role_matrix:[{module_key:'sos_medio_ambiente',access_level:level}]}}})})})})})}
  });
  const sb={from(table) {
    const scopes=[];
    let mode='select';let payload=null;
    const q={
      select(fields){calls.push(['select',fields]);return q},order(){return q},ilike(){return q},
      eq(key,value){scopes.push([key,value]);calls.push(['eq',key,value]);return q},
      insert(row){calls.push(['insert',row]);return Promise.resolve({data:null,error:null})},
      upsert(rows,options){calls.push(['upsert',rows,options]);return Promise.resolve({error:null})},
      update(row){mode='update';payload=row;calls.push(['update',row]);return q},
      maybeSingle(){assert.equal(mode,'update');assert.ok(scopes.some(([k,v])=>k==='organization_id'&&v==='qa-org'));return Promise.resolve({error:null,data:scopes.some(([k,v])=>k==='id'&&v==='own-id')?{id:'own-id'}:null})},
      then(resolve){assert.ok(scopes.some(([k,v])=>k==='organization_id'&&v==='qa-org'));return Promise.resolve({data:[{componente:'Agua',cumple:true,etapa:'Operación'}],error:null}).then(resolve)},
    };
    calls.push(['table',table]);return q;
  }};
  const source=load('app/api/sostenibilidad/compromisos-ambientales/route.ts',{
    'next/server':next,'@/lib/api/module-access':auth,'@/lib/supabase-server':{getSupabaseServerClient:()=>sb},
    '@/lib/xlsx':{loadXlsxModule:async()=>({read:()=>({SheetNames:['Sheet'],Sheets:{Sheet:{}}})}),sheetToMatrix:()=>[['NÚMERO','ETAPA DEL PROYECTO','COMPONENTE','COMPROMISOS AMBIENTALES','CUMPLE'],[4,'Operación','Agua','Cotejar','X']]},
  });
  return {source,calls};
}
const get={url:'https://example.invalid/api/sostenibilidad/compromisos-ambientales'};
const jsonRequest=body=>({url:get.url,headers:{get:()=> 'application/json'},json:async()=>body});
test('anonymous and SR are denied all routes before touching the RCA table',async()=>{
  for(const [level,status] of [['anonymous',401],['SR',403]]){
    const {source,calls}=fixture(level);
    for(const method of ['GET','POST','PATCH']) assert.equal((await source[method](get)).status,status);
    assert.deepEqual(calls,[]);
  }
});
test('LEC may read only its organization including stats, but cannot insert/import/update',async()=>{
  const {source,calls}=fixture('LEC');
  assert.equal((await source.GET(get)).status,200);
  assert.equal(calls.filter(x=>x[0]==='eq'&&x[1]==='organization_id'&&x[2]==='qa-org').length,2);
  const count=calls.length;
  assert.equal((await source.POST(get)).status,403);
  assert.equal((await source.PATCH(get)).status,403);
  assert.equal(calls.length,count);
});
test('ED uses authenticated organization and rejects foreign update; ignores foreign org in body',async()=>{
  const {source,calls}=fixture('ED');
  assert.equal((await source.POST(jsonRequest({numero:4,etapa:'Operación',componente:'Agua',compromiso:'Cotejar',cumple:true,organization_id:'foreign',id:'foreign'}))).status,200);
  const insert=calls.find(x=>x[0]==='insert')[1];assert.equal(insert.organization_id,'qa-org');assert.equal(insert.id,undefined);
  assert.equal((await source.PATCH(jsonRequest({id:'foreign-id',cumple:false,organization_id:'foreign'}))).status,404);
  assert.equal((await source.PATCH(jsonRequest({id:'own-id',cumple:false,organization_id:'foreign'}))).status,200);
  assert.equal(calls.filter(x=>x[0]==='update').every(x=>!('organization_id' in x[1])&&!('id'in x[1])),true);
});
test('ED import upserts only the authenticated composite tenant/folio key in one statement',async()=>{
  const {source,calls}=fixture('ED');
  const r=await source.POST({headers:{get:()=> 'multipart/form-data'},formData:async()=>({get:()=>new File(['test'],'rca.xlsx')})});
  assert.equal(r.status,200);
  const e=calls.find(x=>x[0]==='upsert');assert.equal(e[1][0].organization_id,'qa-org');assert.equal(e[2].onConflict,'organization_id,numero');
});

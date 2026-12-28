import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { transpileTypeScript } from './helpers/transpile-typescript.mjs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';

const api=readFileSync(new URL('../app/api/legal/contract-control/route.ts',import.meta.url),'utf8');
const ui=readFileSync(new URL('../app/dashboard/legal/control-contractual/page.tsx',import.meta.url),'utf8');
const [focus,comparison]=await Promise.all([
 import('../lib/project-control/legal-contract-focus.mjs'),
 import('../lib/legal/contract-control.mjs'),
]);
function routeBody(text){
 return transpileTypeScript(text.replace(/^import [^\n]+\n/gm,'').replace(/^export /gm,''));
}
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',project='33333333-3333-4333-8333-333333333333',otherProject='44444444-4444-4444-8444-444444444444';
const foreign='org-b',org='org-a',fixtureUrl='https://example.invalid/private-contract';
const sample={id,organization_id:org,contract_number:'C-001',compliance_status:null,file_url:fixtureUrl};
function sandbox({access='LEC',rows=[sample,{...sample,id:other},{...sample,organization_id:foreign}],linkFailure=false,queryFailure=false,forcedCount}={}){
 const calls=[];
 const links=[{id:'link',organization_id:org,project_id:project,contract_id:id}];
 const supabase={from(table){
   calls.push(table);
   assert.ok(table==='contracts'||table==='project_control_contract_links','Only the two existing sources are allowed');
   let candidates=table==='contracts'?rows:links;
   const builder={
     select(){return this;},
     eq(k,v){candidates=candidates.filter(row=>row[k]===v);return this;},
     order(){return this;},
     limit(n){return queryFailure?{error:'fixture-error'}:{data:candidates.slice(0,n),count:forcedCount??candidates.length};},
     maybeSingle(){return linkFailure?{error:'fixture-error'}:{data:candidates.length===1?candidates[0]:null};}
   };
   return builder;
 }};
 const NextResponse={json:(body,options)=>({body,status:options.status??200,headers:options.headers})};
 const getOrganizationContext=()=>({ok:true,userId:'legal-user',role:'legal',organizationId:org,supabase});
 const get=runInNewContext(routeBody(api)+'\nGET',{...focus,...comparison,URL,NextResponse,getOrganizationContext,getModuleAccessLevel:()=>access,MODULE_KEYS:{LEGAL_MODULO:'legal_modulo'}},{timeout:1000});
 const query=(contract=id,p=project)=>new URLSearchParams({contrato:contract,proyecto:p,anio:'2027'});
 return {request:(q=query())=>get({nextUrl:{searchParams:q}}),query,calls};
}
test('exact contract despite identical folio; response is private and no-store',async()=>{
 const a=await sandbox().request();
 assert.equal(a.status,200);assert.equal(a.body.data.length,1);assert.equal(a.body.data[0].id,id);
 assert.ok(!JSON.stringify(a.body).includes(fixtureUrl));
 assert.equal(a.headers['Cache-Control'],'private, no-store');
});
test('same folio in another project never substitutes for the linked contract',async()=>{
 const s=sandbox();
 assert.equal((await s.request(s.query(other))).status,404);
 assert.equal((await s.request(s.query(id,otherProject))).status,404);
 assert.deepEqual(s.calls,['project_control_contract_links','project_control_contract_links']);
});
test('a matching ID in a different organization is not returned',async()=>{
 const s=sandbox({rows:[{...sample,organization_id:foreign}]});
 assert.equal((await s.request()).status,404);
});
test('unauthorized users are denied before reading contract data',async()=>{
 const s=sandbox({access:'NO'});assert.equal((await s.request()).status,403);assert.equal(s.calls.length,0);
});
test('a link-source error is not interpreted as a missing file',async()=>{
 const s=sandbox({linkFailure:true}); const a=await s.request();assert.equal(a.status,503);assert.equal(a.body.data,undefined);
 assert.deepEqual(s.calls,['project_control_contract_links']);
});
test('failed and incomplete contract reads stay unverifiable, not no-evidence',async()=>{
 for(const options of [{queryFailure:true},{forcedCount:2}]){
  const a=await sandbox(options).request();assert.equal(a.status,503);assert.equal(a.body.data,undefined);
 }
});
test('registered evidence is not compliance, and explicit null is missing',async()=>{
 const registered=(await sandbox().request()).body;
 const missing=(await sandbox({rows:[{...sample,file_url:null}]}).request()).body;
 assert.equal(registered.data[0].evidence_status,'registered');
 assert.equal(registered.data[0].compliance_status,null);
 assert.equal(registered.summary.without_evidence,0);
 assert.equal(registered.summary.evidence_unverifiable,0);
 assert.equal(missing.data[0].evidence_status,'not_registered');
 assert.equal(missing.data[0].has_evidence,false);
 assert.equal(missing.data[0].compliance_status,null);
 assert.equal(missing.summary.without_evidence,1);
 assert.equal(missing.summary.evidence_unverifiable,0);
});
test('malformed or absent metadata is unverifiable and not counted as missing',async()=>{
 for(const value of ['   ',undefined,'not-a-url','https://','https://user:secret@example.invalid/private','javascript:alert(1)','https://example.invalid/with space']){
  const a=await sandbox({rows:[{...sample,file_url:value}]}).request();
  assert.equal(a.body.data[0].evidence_status,'unverifiable');
  assert.equal(a.body.data[0].has_evidence,false);
  assert.equal(a.body.summary.without_evidence,0);
  assert.equal(a.body.summary.evidence_unverifiable,1);
  assert.ok(!Object.hasOwn(a.body.data[0],'file_url'));
 }
});
test('partial portfolio counts only available evidence and explicitly says it is incomplete',async()=>{
 const a=await sandbox({rows:[sample,{...sample,id:other,file_url:'   '}],forcedCount:3}).request(new URLSearchParams());
 assert.equal(a.body.coverage.complete,false);
 assert.equal(a.body.coverage.available,2);
 assert.equal(a.body.summary.without_evidence,0);
 assert.equal(a.body.summary.evidence_unverifiable,1);
});
test('exact backlink keeps the matching project and budget year',()=>{
 const s=sandbox();const context=focus.readLegalContractFocus(s.query());const url=new URL(focus.legalContractProjectBack(context),'https://example.invalid');
 assert.ok([...url.searchParams.values()].includes(project));assert.equal(url.searchParams.get('year'),'2027');
});
test('screen distinguishes three states, keeps separate filters and scopes guidance to the focused contract',()=>{
 for(const label of ['Respaldo registrado','Sin respaldo registrado','Respaldo no verificable'])assert.ok(ui.includes(label));
 assert.ok(ui.includes("filter==='evidence'?readEvidenceStatus(item.evidence_status)==='not_registered'"));
 assert.ok(ui.includes("filter==='evidence-unverifiable'?readEvidenceStatus(item.evidence_status)==='unverifiable'"));
 assert.ok(ui.includes('focused?<p className="mt-2 break-words text-sm">{evidence.next}'));
 assert.ok(ui.includes('Reintenta antes de clasificar el respaldo como faltante'));
 assert.ok(ui.includes('Consultar respaldo financiero'));
 assert.ok(!ui.includes('file_url'));
});

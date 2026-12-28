import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {projectEvidenceQuery,projectEvidenceFocusHref,projectProgressEvidence,projectChileDate,validProgressCut,PROJECT_EVIDENCE_HREF} from '../lib/project-control/progress-evidence.mjs';

const id = i => '00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const today='2026-12-18',organizationId='organization',generatedAt='2026-12-18T19:00:00Z';
const project = (i,name='Proyecto '+i)=>({id:id(i),project_name:name,requesting_area:'Área operativa'});
const obs = (i,count,physical_progress_pct,opts={})=>({id:id(count),organization_id:organizationId,project_id:id(i),observed_on:'2026-12-10',recorded_at:'2026-12-11T13:00:00Z',
  physical_progress_pct,source_reference:'Informe de inspección',source_document_id:null,source_sha256:null,...opts});
const sha='a'.repeat(64);
const doc=opts=>({id:id(990),organization_id:organizationId,original_name:'Informe.pdf',area:'ingenieria',storage_bucket:'document-intake',status:'linked',sha256:sha,...opts});
const run=(projects,history,documents=[],opts={})=>projectProgressEvidence({portfolio:{area:'engineering',projects,project_total:projects.length},history,documents,organizationId,today,cut:today,generatedAt,...opts});

test('selects latest observed record deterministically and distinguishes recorded zero from missing',()=>{
  const out=run([project(1),project(2),project(3),project(4)],[
    obs(1,101,48,{observed_on:'2026-12-05',recorded_at:'2026-12-17T12:00:00Z'}),
    obs(1,103,'0.00',{source_document_id:id(990),source_sha256:sha,recorded_at:'2026-12-11T13:00:00Z'}),
    obs(1,102,3),
    obs(2,104,19,{source_document_id:id(951),source_sha256:sha}),
    obs(3,105,25),
  ],[doc()]);
  assert.deepEqual(out.counts,{documented:1,reference:1,review:1,missing:1});
  assert.deepEqual(out.entries.map(x=>x.status),['review','missing','reference','documented']);
  const zero=out.entries.find(x=>x.id===id(1)),unknown=out.entries.find(x=>x.id===id(4));
  assert.equal(zero.percent,0);
  assert.equal(zero.documentName,'Informe.pdf');
  assert.equal(unknown.percent,null);
  assert.match(zero.href,/ingenieria\/proyectos\?project=/);
});

test('unavailable, changed or wrongly scoped file metadata never confirms evidence',()=>{
  const one=[project(1)],reading=[obs(1,110,12,{source_document_id:id(990),source_sha256:sha})];
  for(const patch of [{sha256:'b'.repeat(64)},{area:'finanzas'},{status:'pending'},{storage_bucket:'other'},{original_name:'[QA] documento'}]){
    const entry=run(one,reading,[doc(patch)]).entries[0];
    assert.equal(entry.status,'review');
    assert.equal(entry.documentName,null);
  }
  assert.equal(run(one,reading,[doc({organization_id:'other'})]),null);
  assert.equal(run(one,[obs(2,111,12)]),null);
  assert.equal(run(one,[obs(1,112,12,{organization_id:'other'})]),null);
  assert.equal(run(one,[obs(1,113,12,{observed_on:'2026-12-20'})]),null);
  assert.equal(run(one,[],[],{portfolio:{area:'engineering',projects:one,project_total:5}}),null);
  assert.equal(run(one,[],[],{portfolio:{area:'legal',projects:one,project_total:1}}),null);
});

test('uses the local calendar and excludes explicitly labelled trial projects and observations',()=>{
  assert.equal(projectChileDate(new Date('2026-12-18T02:15:00Z')),'2026-12-17');
  for(const value of ['2026-02-30','2027-01-01','999',''])assert.equal(validProgressCut(value,today),false);
  const shape=run([project(1),project(2,'UAT-proyecto')],[obs(1,101,80,{source_reference:'UAT: ejemplo'}),obs(2,102,17)]);
  assert.equal(shape.total,1);
  assert.equal(shape.entries[0].status,'missing');
  const zero=run([],[]);
  assert.equal(zero.total,0);
  assert.deepEqual(zero.entries,[]);
});

test('route reuses exact existing actor authorization and does not fetch bytes, include money or write',()=>{
  const file=path=>readFileSync(path,'utf8');
  const api=file('app/api/project-control/progress-evidence/route.ts');
  assert.match(api,/p_organization_id:org,p_actor_id:context.userId/);
  assert.ok(api.indexOf("rpc('project_control_portfolio_v1'")<api.indexOf(".from('project_control_progress')"));
  assert.match(api,/\.eq\('organization_id',org\)\.in\('project_id',batch\)\.lte\('observed_on',cut\)/);
  assert.match(api,/\.eq\('organization_id',org\)\.eq\('area','ingenieria'\)/);
  assert.doesNotMatch(api,/storage\.from|createSignedUrl|\.(insert|update|delete)\(|(?:allocated|actual)_clp|function POST/);
  assert.match(file('proxy.ts'),/path === '\/api\/project-control\/progress-evidence'\) return readOnly/);
  const ui=file('components/project-control/project-evidence-workspace.tsx');
  assert.match(ui,/row.percent===null\?'Avance no informado':pct\.format/);
  assert.match(ui,/No certifica el avance/);
  assert.equal(PROJECT_EVIDENCE_HREF,'/dashboard/proyectos/evidencia');
});

test('project coverage links preserve exact authorized date and state without expanding permissions',()=>{
 assert.equal(projectEvidenceFocusHref(today,'review',true,today),'/dashboard/proyectos/evidencia?corte=2026-12-18&estado=review');
 assert.equal(projectEvidenceFocusHref(today,'review',false,today),null);
 assert.equal(projectEvidenceFocusHref('2026-12-19','review',true,today),null);
 assert.equal(projectEvidenceFocusHref(today,'__proto__',true,today),null);
 assert.deepEqual(projectEvidenceQuery({corte:today,estado:'missing'},today),{cut:today,filter:'missing'});
 assert.deepEqual(projectEvidenceQuery({corte:['2026-12-17'],estado:'constructor'},today),{cut:null,filter:'all'});
 assert.deepEqual(projectEvidenceQuery({corte:'2026-02-30',estado:['review']},today),{cut:null,filter:'all'});
 const page=readFileSync('app/dashboard/proyectos/evidencia/page.tsx','utf8');
 const ui=readFileSync('components/project-control/project-evidence-workspace.tsx','utf8');
 assert.match(page,/projectEvidenceQuery\(await searchParams,projectChileDate\(\)\)/);
 assert.match(ui,/useState<ProgressEvidenceState\|'all'>\(initial.filter\)/);
 assert.match(ui,/access.canView\('prod_topografia'\)\|\|access.canView\('fin_finanzas'\)/);
});

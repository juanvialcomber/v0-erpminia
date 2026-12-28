import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {parseLabReviewFilters,labRowKey,labMessageKey,eligiblePlantGrains,projectLabReview,attachLabPageDetails,LAB_QUEUES} from '../lib/production/laboratory-review.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=u(1),otherOrg=u(2),actor=u(3),plant=u(4),mine=u(5),otherGroup=u(6);
const queueNames=LAB_QUEUES.slice(0,6);
function rowsFixture(){
 const priority=[],gates=[],facts=[],sources=new Map();
 let i=0;
 function row(queue,family,structured){
  const j=++i,attachment=u(1000+j),msg=j,sourceMode=j%2?'plant':'mine';
  const base={organization_id:org,message_id:msg,attachment_id:attachment,table_index:0,row_index:0,source_family:family};
  const date='2026-01-01', flags={has_formula_error:queue==='review_excel_formula_errors',has_structure_error:queue==='review_column_alignment',has_date_gap:queue==='review_document_sample_date'};
  const doc=flags.has_date_gap?null:date;
  priority.push({...base,...flags,document_sample_date:doc,whatsapp_sent_date_cl:'2026-01-02',canonical_cutoff_date:'2026-01-05',matching_content_rows:queue==='review_cross_group_versions'?2:1,content_fingerprint:'fixture-'+j,review_queue:queue,headers:['Dato'],source_cells:[flags.has_formula_error?'#DIV/0!':0],approved_for_canonical_import:false});
  gates.push({...base,...flags,resolved_sample_date:doc,date_resolution:'document',next_action:queue===queueNames[0]?'awaiting_canonical_source_validation':'review',approved_for_canonical_import:false});
  if(structured)facts.push({...base,sample_date_candidate:doc,sample_context:family==='planta_turno'?(j%2?'A':'B'):'contexto sintético',measurement_kind:family==='planta_turno'?'ley_cabeza_pct':family==='cancha_o_chancado'?'ley_cu_total_reportada':'valor_concentrado_sin_unidad_confirmada',raw_measurement:flags.has_formula_error?'#DIV/0!':'0',original_value:'0',validated_for_official_use:false});
  sources.set(attachment,{messageId:String(msg),mode:sourceMode,available:j!==1});
 }
 for(const [family,n] of [['planta_turno',41],['cancha_o_chancado',23],['concentrado_muestra',16]])for(let j=0;j<n;j++)row(queueNames[0],family,true);
 for(const [index,n] of [[1,54],[2,39],[3,26],[4,23],[5,20]])for(let j=0;j<n;j++)row(queueNames[index],index===5?'layout_unresolved':'planta_turno',i<191);
 return {priority,gates,facts,sources,organizationId:org};
}
const params=(queue=queueNames[0],family='all',page=1)=>({queue,family,page});
test('queue denominator 242 vs 191 facts, priority 80 with grain separation, exact pagination and no invented zero',()=>{
 const input=rowsFixture(),all=projectLabReview({...input,filters:params()});
 assert.deepEqual(all.summary,{rows:242,approved:0,structuredCandidates:191,structuredValidated:0,gateMismatch:0});
 assert.deepEqual(all.queues.slice(0,6).map(x=>x.count),[80,54,39,26,23,20]);
 assert.equal(all.filteredCount,80);assert.equal(all.rows.length,10);assert.equal(all.pages,8);
 assert.equal(all.rows[0].comparison.state,'no_canonical_counterpart');
 assert.equal(all.rows[0].reportedValue,'0');
 assert.equal(all.rows[0].comparison.canonical,null);
 assert.equal(all.rows[0].evidenceHref,null);
 const cancha=projectLabReview({...input,filters:params(queueNames[0],'cancha_o_chancado')});
 assert.equal(cancha.filteredCount,23);assert.equal(cancha.rows[0].comparison.state,'grain_or_unit_unconfirmed');
 const concentrate=projectLabReview({...input,filters:params(queueNames[0],'concentrado_muestra',2)});
 assert.equal(concentrate.filteredCount,16);assert.equal(concentrate.rows.length,6);
 assert.equal(concentrate.rows[0].comparison.delta,null);
 const formula=projectLabReview({...input,filters:params(queueNames[4])});
 assert.equal(formula.rows[0].flags.formula,true);assert.equal(formula.rows[0].cells[0].value,'#DIV/0!');
 const unknown=projectLabReview({...input,canonicalAvailable:false,filters:params()});
 assert.equal(unknown.rows[0].comparison.state,'canonical_unavailable');
 assert.equal(unknown.summary.rows,242);
 assert.equal(parseLabReviewFilters(new URLSearchParams('queue=wrong')),null);
 assert.equal(parseLabReviewFilters(new URLSearchParams('page=-1')),null);
 assert.deepEqual(parseLabReviewFilters(new URLSearchParams()),params());
});
test('exact row version and gate match, canonical date/shift unique, duplicates and malformed org fail closed',()=>{
 const input=rowsFixture();
 const p=input.priority[0],f=input.facts[0],key=labRowKey(p);
 assert.equal(key,labRowKey(f));
 assert.ok(eligiblePlantGrains(input).some(x=>x.date===p.document_sample_date&&x.shift===f.sample_context));
 const canonical={organization_id:org,operation_date:p.document_sample_date,shift_code:f.sample_context,head_grade:0,plant_validation_status:'valid',metallurgy_state:'assayed',source_file:'synthetic.xlsx',source_row:1};
 let result=projectLabReview({...input,canonicalRows:[canonical],filters:params()});
 assert.equal(result.rows[0].comparison.state,'compare_exact_grain');
 assert.equal(result.rows[0].comparison.delta,0);
 result=projectLabReview({...input,canonicalRows:[canonical,{...canonical}],filters:params()});
 assert.equal(result.rows[0].comparison.state,'ambiguous_canonical_counterpart');
 assert.equal(result.rows[0].comparison.delta,null);
 result=projectLabReview({...input,gates:input.gates.slice(1),filters:params()});
 assert.equal(result.rows[0].comparison.state,'gate_mismatch');assert.equal(result.summary.gateMismatch,1);
 assert.throws(()=>projectLabReview({...input,priority:[...input.priority,p],filters:params()}),/IDENTITY_AMBIGUOUS/);
 assert.throws(()=>projectLabReview({...input,priority:[...input.priority,{...p,organization_id:otherOrg}],filters:params()}),/TENANT_MISMATCH/);
 const version=projectLabReview({...input,filters:params()});
 assert.throws(()=>attachLabPageDetails(version,[{...p,content_fingerprint:'new-version'}],org),/VERSION_CHANGED/);
 const detail=attachLabPageDetails(version,input.priority,org);
 assert.equal(detail.rows[0].cells[0].value,'0');
});
function compile(path,mocks,globals={}){
 const exports={};const source=ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(source,{exports,require:id=>mocks[id]??{},...globals});return exports;
}
const helper={parseLabReviewFilters,labMessageKey,labRowKey,eligiblePlantGrains,projectLabReview,attachLabPageDetails,LAB_QUEUES};
function readerFixture({mismatch=false,groupChanged=false,missingView=false,canonicalFailed=false}={}){
 const input=rowsFixture();
 const groups=[
 {id:plant,organization_id:org,display_name:'Planta Patagua',chat_id:'plant-fixture',enabled:true},
 {id:mine,organization_id:org,display_name:'Grupo 2',chat_id:'mine-fixture',enabled:true},
 {id:otherGroup,organization_id:org,display_name:'Otro',chat_id:'other-fixture',enabled:true},
 ];
 const attachments=input.priority.map((row,i)=>({id:row.attachment_id,organization_id:org,message_id:row.message_id,group_id:i===2?otherGroup:i%2?mine:plant,mime_type:'image/jpeg',storage_path:org+'/fixture',download_status:i===0?'missing':'stored',sha256:(i===2?'c':'a').repeat(64)}));
 const messages=attachments.map(a=>({id:a.message_id,organization_id:org,group_id:a.group_id}));
 if(mismatch)messages[0].group_id=mine;
 const tables={motil_whatsapp_groups:groups,motil_whatsapp_laboratory_review_priority_v2:input.priority,
 motil_whatsapp_laboratory_import_gate_v1:input.gates,motil_whatsapp_laboratory_structured_facts_v1:input.facts,
 motil_whatsapp_attachments:attachments,motil_whatsapp_messages:messages,production_metallurgy_deterministic_v2:[]};
 const calls=[];
 let groupReads=0;
 const db={from(table){
  let rows=[...(tables[table]||[])],start=0,end=Infinity,fields='';
  const call={table,filters:[],fields:''};calls.push(call);
  if(table==='motil_whatsapp_groups'&&++groupReads>1&&groupChanged)rows=rows.filter(x=>x.id!==plant);
  const q={select(value){fields=value;call.fields=value;return this},eq(k,v){call.filters.push([k,v]);rows=rows.filter(r=>r[k]===v);return this},
   in(k,v){call.filters.push([k,v]);rows=rows.filter(r=>v.map(String).includes(String(r[k])));return this},order(){return this},
   limit(v){end=v-1;return this},range(a,b){start=a;end=b;return this},
   then(resolve){return Promise.resolve((missingView&&table.endsWith('import_gate_v1'))||(canonicalFailed&&table==='production_metallurgy_deterministic_v2')?{data:null,error:'synthetic failure'}:{data:rows.slice(start,end+1).map(row=>Object.fromEntries(fields.split(',').map(k=>[k,row[k]]))),error:null}).then(resolve)}};
  return q;
 }};
 const {readLaboratoryReview}=compile('lib/production/read-laboratory-review.ts',{
  '@/lib/messages/whatsapp-operational-projection.mjs':{groupPermittedForMode:(g,mode)=>g.enabled&&(mode==='plant'?g.id===plant:g.id===mine)},
  '@/lib/production/laboratory-review.mjs':helper,
 });
 return {calls,read:()=>readLaboratoryReview({organizationId:org,supabase:db},params())};
}
test('real reader tenant scopes all queries, excludes unapproved groups, page-only raw cells and evidence links',async()=>{
 const h=readerFixture();
 const data=await h.read();
 assert.equal(data.summary.rows,241);
 assert.equal(data.filteredCount,79);
 assert.ok(data.rows.every(row=>row.messageId!=='3'));
 assert.equal(data.rows[0].evidenceHref,null);
 assert.equal(data.rows[1].evidenceHref,'/api/produccion/whatsapp-evidence/'+u(1002)+'?mode=mine');
 assert.ok(!JSON.stringify(data).includes('storage_path'));
 assert.equal(data.grainSummary.originals.count,1);assert.equal(data.grainSummary.originals.accessible,1);assert.equal(data.grainSummary.originals.attachmentCount,40);
 assert.doesNotMatch(JSON.stringify(data),/a{64}|c{64}/);
 assert.ok(h.calls.some(c=>c.table==='motil_whatsapp_attachments'&&c.fields.includes('sha256')));
 assert.ok(h.calls.every(c=>c.filters.some(([key,value])=>key==='organization_id'&&value===org)));
 const raw=h.calls.filter(c=>c.table==='motil_whatsapp_laboratory_review_priority_v2'&&c.fields.includes('source_cells'));
 assert.equal(raw.length,1);assert.ok(raw[0].filters.some(([key,value])=>key==='attachment_id'&&value.length<=10));
 for(const options of [{mismatch:true},{groupChanged:true},{missingView:true}]){
  await assert.rejects(readerFixture(options).read(),/LAB_/);
 }
 const failed=await readerFixture({canonicalFailed:true}).read();
 assert.equal(failed.canonicalAvailable,false);
 assert.equal(failed.rows[0].comparison.state,'canonical_unavailable');
 assert.equal(failed.summary.rows,241);
});
test('real Química endpoint requires both module permissions and same verified organization before calling reader',async()=>{
 function fixture({chem=true,ops=true,tenant=org,user=actor,sourceError=false}={}){
  const calls=[];
  const {GET}=compile('app/api/produccion/quimica/route.ts',{
   'next/server':{NextResponse:{json:(body,opts)=>({body,status:opts?.status??200,headers:opts?.headers})}},
   '@/lib/api/module-access':{MODULE_KEYS:{PROD_QUIMICA:'chem',PROD_OPERACIONES:'ops'},requireModuleAccess:async(_r,key)=>{calls.push(key);return (key==='chem'?chem:ops)?{authorized:true,organizationId:tenant,user:{id:user}}:{authorized:false,response:{status:403}}}},
   '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,organizationId:org,userId:actor})},
   '@/lib/production/laboratory-review.mjs':helper,
   '@/lib/production/read-laboratory-review':{readLaboratoryReview:async(ctx,filters)=>{calls.push('read');assert.equal(ctx.organizationId,org);assert.equal(filters.queue,queueNames[0]);if(sourceError)throw Error('private source fault');return {summary:{rows:242}}}},
  });
  return {calls,get:(query='review=laboratory')=>GET({nextUrl:{searchParams:new URLSearchParams(query)}})};
 }
 for(const opts of [{chem:false},{ops:false},{tenant:otherOrg},{user:u(999)}]){
  const h=fixture(opts);assert.equal((await h.get()).status,403);assert.ok(!h.calls.includes('read'));
 }
 const h=fixture();const response=await h.get();assert.equal(response.status,200);assert.equal(response.headers['Cache-Control'],'private, no-store');assert.deepEqual(h.calls,['chem','ops','read']);
 assert.equal((await fixture().get('review=laboratory&page=0')).status,400);
 const fail=await fixture({sourceError:true}).get();assert.equal(fail.status,503);assert.doesNotMatch(JSON.stringify(fail.body),/private source fault|rows/);
});
const jsx=(type,props)=>({type,props});
function flatten(tree){const out=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(n?.props){out.push(n);walk(n.props.children)}}walk(tree);return out}
function text(n){return Array.isArray(n)?n.map(text).join(''):n?.props?text(n.props.children):typeof n==='string'||typeof n==='number'?String(n):''}
function uiFixture({initial=[queueNames[0],'all',1,null],error=null,sourceAvailable=true}={}){
 let cursor=0,state=[...initial],url;
 const input=rowsFixture();
 const {LaboratoryReviewQueue}=compile('components/production/laboratory-review-queue.tsx',{
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  react:{useState:v=>{const i=cursor++;if(i>=state.length)state[i]=v;return [state[i],next=>{state[i]=next}]}},
  swr:{__esModule:true,default:key=>{assert.deepEqual(Array.from(key).slice(1),[org,actor]);url=key[0];const filters=parseLabReviewFilters(new URL(url,'https://fixture.invalid').searchParams);return {data:projectLabReview({...input,filters,sourceAvailable}),error,isLoading:false,mutate(){}}}},
  '@/components/ui/button':{Button:'Button'},'@/components/ui/badge':{Badge:'Badge'},'@/components/ui/state-panel':{StatePanel:'StatePanel'},
  '@/lib/production/laboratory-review.mjs':helper,
 });
 return {draw(){cursor=0;const tree=LaboratoryReviewQueue({session:[org,actor]});assert.match(url,/review=laboratory/);return tree}};
}
const button=(tree,label)=>flatten(tree).find(n=>n.type==='Button'&&text(n)===label);
test('actual queue TSX prioritizes 80, filters and paginates while missing values remain not zero, errors do not render counts',()=>{
 const h=uiFixture();let tree=h.draw();
 assert.match(text(tree),/Cotejar por grano exacto \(80\)/);
 assert.match(text(tree),/Hechos estructurados191/);
 assert.match(text(tree),/No aprobado/);
 assert.match(text(tree),/Valor reportado: 0/);
 assert.match(text(tree),/Sin contraparte en la fuente canónica disponible/);
 assert.match(text(tree),/1–10 de 80/);
 assert.equal(flatten(tree).filter(n=>n.type==='a').length,9);
 button(tree,'Siguiente').props.onClick();tree=h.draw();assert.match(text(tree),/11–20 de 80/);
 button(tree,'Errores de fórmula (23)').props.onClick();tree=h.draw();assert.match(text(tree),/1–10 de 23/);assert.match(text(tree),/Error de fórmula/);
 const e=uiFixture({error:{message:'Error sintético'}}).draw();
 assert.ok(flatten(e).some(n=>n.type==='StatePanel'&&n.props.tone==='error'));assert.doesNotMatch(text(e),/Filas para revisar242/);
 const noSource=uiFixture({sourceAvailable:false}).draw();assert.ok(flatten(noSource).some(n=>n.type==='StatePanel'&&n.props.tone==='warning'));assert.doesNotMatch(text(noSource),/Filas para revisar242/);
});

test('one grain per strict calendar day and turn; repeats and variants are counts, not averaged laws',()=>{
 const input=rowsFixture(), out=projectLabReview({...input,filters:params()});
 assert.equal(out.grainSummary.turns,2);assert.equal(out.grainSummary.days,1);
 assert.equal(out.grainSummary.candidateRows,41);assert.equal(out.grainSummary.missingCounterpart,2);assert.equal(out.grainSummary.comparable,0);
 const a=out.grainSummary.groups[0];assert.equal(a.reportedVariants,1);assert.equal(a.missingValues,0);
 const exact={...params(queueNames[0],'planta_turno'),grain:{date:a.date,shift:a.shift}};
 const page=projectLabReview({...input,filters:exact});
 assert.equal(page.filteredCount,a.candidateRows);assert.ok(page.rows.every(r=>r.documentDate===a.date&&r.sampleContext===a.shift));
 assert.equal(page.grainSummary.turns,2);
 const q=new URLSearchParams('queue='+queueNames[0]+'&family=planta_turno&grainDate=2026-01-01&grainShift=A');
 assert.deepEqual(parseLabReviewFilters(q),exact);
 for(const invalid of ['grainDate=2026-02-30&grainShift=A','grainDate=2026-01-01','grainDate=2026-01-01&grainShift=X','grainDate=2026-01-01&grainShift=A&grainShift=B']){
  assert.equal(parseLabReviewFilters(new URLSearchParams('family=planta_turno&'+invalid)),null);
 }
 assert.equal(parseLabReviewFilters(new URLSearchParams('family=cancha_o_chancado&grainDate=2026-01-01&grainShift=A')),null);
 const unavailable=projectLabReview({...input,canonicalAvailable:false,filters:params()});
 assert.equal(unavailable.grainSummary.missingCounterpart,0);assert.equal(unavailable.grainSummary.pending,2);
 const facts=input.facts.map((f,i)=>i===2?{...f,raw_measurement:'1,25'}:i===4?{...f,raw_measurement:'150'}:f);
 const variants=projectLabReview({...input,facts,filters:params()}).grainSummary.groups[0];
 assert.equal(variants.reportedVariants,2);assert.equal(variants.missingValues,1);
});
test('invalid plant validation and nonphysical percentages cannot yield a numerical difference',()=>{
 const input=rowsFixture(),p=input.priority[0],f=input.facts[0];
 const base={organization_id:org,operation_date:p.document_sample_date,shift_code:f.sample_context,head_grade:0,metallurgy_state:'assayed',source_file:'fixture',source_row:1};
 for(const row of [base,{...base,plant_validation_status:'rejected'},{...base,plant_validation_status:'valid',head_grade:101},{...base,plant_validation_status:'valid',head_grade:-1}]){
  const result=projectLabReview({...input,canonicalRows:[row],filters:params()});
  assert.equal(result.rows[0].comparison.state,'canonical_value_pending');assert.equal(result.rows[0].comparison.delta,null);
 }
 const real={...base,plant_validation_status:'valid'};
 const r=projectLabReview({...input,canonicalRows:[real],filters:params()});
 assert.equal(r.rows[0].comparison.delta,0);assert.equal(r.grainSummary.comparable,1);
});
test('actual queue opens exact grain and clears filter without mixing families or unverified states',()=>{
 const h=uiFixture();let tree=h.draw();
 assert.match(text(tree),/2 turnos documentales/);assert.match(text(tree),/41 filas/);
 const exact=flatten(tree).find(n=>n.type==='Button'&&n.props['aria-label']==='Ver candidatos 01/01/2026 turno A');
 assert.ok(exact);exact.props.onClick();tree=h.draw();
 assert.match(text(tree),/Filtro exacto: 01\/01\/2026 · Turno A/);
 assert.match(text(tree),/1–10 de 21/);
 button(tree,'Quitar filtro de turno').props.onClick();tree=h.draw();
 assert.doesNotMatch(text(tree),/Filtro exacto/);assert.match(text(tree),/1–10 de 41/);
 assert.match(read('components/production/chemistry-dashboard.tsx'),/access.canView\('prod_quimica'\)&&access.canView\('prod_operaciones'\)/);
});

test('document copies share one original; decimal spelling does not conflict, differing numeric readings on same exact grain do',()=>{
 const input=rowsFixture(), h1='a'.repeat(64),h2='b'.repeat(64);
 // first 41 rows are the same two day/shift grains, other families excluded
 for(let i=0;i<41;i++){
  const p=input.priority[i],current=input.sources.get(p.attachment_id);
  input.sources.set(p.attachment_id,{...current,sha256:i===40?'not-a-hash':i<20?h1:h2,mimeType:'image/jpeg'});
 }
 input.facts[0].raw_measurement='1,20';input.facts[2].raw_measurement='1.2';input.facts[4].raw_measurement='1,25';
 const result=projectLabReview({...input,filters:params()});
 const original=result.grainSummary.originals;
 assert.equal(original.count,2);assert.equal(original.attachmentCount,41);assert.equal(original.unverifiedRows,1);
 assert.equal(original.conflictTurns,1);assert.equal(original.accessible,2);
 assert.equal(original.items.reduce((a,o)=>a+o.rows,0),40);
 assert.equal(result.grainSummary.groups[0].sameOriginalConflict,true);assert.equal(result.grainSummary.groups[1].sameOriginalConflict,false);
 assert.equal(original.items[0].turns,2);assert.ok(original.items.every(o=>o.href?.startsWith('/api/produccion/whatsapp-evidence/')));
 assert.ok(original.items.some(o=>o.conflictGrains.length===1));
 assert.ok(original.items.every(o=>o.mediaKind==='image'));
 const conflict=original.items.find(o=>o.conflictGrains.length===1).conflictGrains[0];
 assert.ok(conflict.variants.some(v=>v.value===1.2&&v.rows===2));assert.ok(conflict.variants.some(v=>v.value===1.25&&v.rows===1));
 assert.ok(conflict.variants.every(v=>v.value!==1.225));
 assert.doesNotMatch(JSON.stringify(result),new RegExp(h1+'|'+h2+'|storage_path'));
 const map=new Map([...input.sources].map(([key,src])=>[key,{...src,available:false}]));
 const inaccessible=projectLabReview({...input,sources:map,filters:params()}).grainSummary.originals;
 assert.equal(inaccessible.count,2);assert.equal(inaccessible.accessible,0);assert.ok(inaccessible.items.every(o=>o.href===null));
});
test('same hash across two different shifts does not imply conflicting measurement; hash casing is normalized and invalid hashes stay unknown',()=>{
 const input=rowsFixture(),h='C'.repeat(64);
 for(let i=0;i<41;i++){
  const p=input.priority[i];input.sources.set(p.attachment_id,{...input.sources.get(p.attachment_id),sha256:i===0?h:h.toLowerCase()});
  input.facts[i].raw_measurement=i%2?'2,0':'1.00';
 }
 const r=projectLabReview({...input,filters:params()});
 assert.equal(r.grainSummary.originals.count,1);assert.equal(r.grainSummary.originals.conflictTurns,0);
 assert.equal(r.grainSummary.originals.items[0].turns,2);assert.equal(r.grainSummary.originals.items[0].rows,41);
 // duplicate file agreeing after decimal normalization is still one source
 input.facts[2].raw_measurement='1,0';
 assert.equal(projectLabReview({...input,filters:params()}).grainSummary.originals.conflictTurns,0);
});

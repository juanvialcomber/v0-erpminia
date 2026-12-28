export const LAB_QUEUES=[
 'validate_against_canonical_by_grain','review_cross_group_versions','await_newer_canonical_cutoff','review_document_sample_date','review_excel_formula_errors','review_column_alignment','other',
];
export const LAB_FAMILIES=['planta_turno','cancha_o_chancado','concentrado_muestra','layout_unresolved','other'];
export const LAB_PAGE_SIZE=10;
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const day=/^\d{4}-\d{2}-\d{2}$/;
const keyId=value=>typeof value==='number'?Number.isSafeInteger(value)&&value>0?String(value):null:typeof value==='string'&&/^[1-9]\d{0,18}$/.test(value)?value:null;
const count=value=>{const n=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;return Number.isSafeInteger(n)&&n>=0?n:null};
const labelQueue=value=>LAB_QUEUES.includes(value)?value:'other';
const labelFamily=value=>LAB_FAMILIES.includes(value)?value:'other';
export function parseLabReviewFilters(params){
 const queue=params.get('queue')||LAB_QUEUES[0],family=params.get('family')||'all',pageRaw=params.get('page')||'1';
 const grainDate=params.get('grainDate'),grainShift=params.get('grainShift');
 if((queue!=='all'&&!LAB_QUEUES.includes(queue))||(family!=='all'&&!LAB_FAMILIES.includes(family))||
  !/^[1-9]\d{0,3}$/.test(pageRaw))return null;
 if(grainDate!==null||grainShift!==null){
  if(params.getAll('grainDate').length!==1||params.getAll('grainShift').length!==1||
    !dateValue(grainDate)||!['A','B'].includes(grainShift)||queue!==LAB_QUEUES[0]||family!=='planta_turno')return null;
  return {queue,family,page:Number(pageRaw),grain:{date:grainDate,shift:grainShift}};
 }
 return {queue,family,page:Number(pageRaw)};
}
export function labMessageKey(value){return keyId(value)}
export function labRowKey(row){
 const msg=keyId(row?.message_id);
 if(!uuid.test(row?.organization_id||'')||!uuid.test(row?.attachment_id||'')||!msg||
   !Number.isSafeInteger(row.table_index)||row.table_index<0||!Number.isSafeInteger(row.row_index)||row.row_index<0)return null;
 return [row.organization_id,msg,row.attachment_id,row.table_index,row.row_index].join('|');
}
function indexRows(rows,org){
 const out=new Map();
 for(const row of rows||[]){
  if(row.organization_id!==org)throw Error('LAB_TENANT_MISMATCH');
  const key=labRowKey(row);
  if(!key||out.has(key))throw Error('LAB_ROW_IDENTITY_AMBIGUOUS');
  out.set(key,row);
 }
 return out;
}
function sourceSet(rows,org,sources){
 const map=indexRows(rows,org);
 return new Map([...map].filter(([,row])=>{const source=sources.get(row.attachment_id);if(!source)return false;if(source.messageId!==keyId(row.message_id))throw Error('LAB_SOURCE_IDENTITY_MISMATCH');return true}));
}
const raw=value=>typeof value==='string'?value:typeof value==='number'&&Number.isFinite(value)?String(value):value===null||value===undefined?null:typeof value==='boolean'?String(value):null;
const numeric=value=>{
 if(typeof value==='number')return Number.isFinite(value)?value:null;
 if(typeof value!=='string'||!/^[-+]?\d+(?:[.,]\d+)?$/.test(value.trim()))return null;
 const parsed=Number(value.trim().replace(',','.'));return Number.isFinite(parsed)?parsed:null;
};
const dateValue=value=>{
 if(typeof value!=='string'||!day.test(value))return null;
 const date=new Date(value+'T12:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value?value:null;
};
const percent=value=>{const n=numeric(value);return n!==null&&n>=0&&n<=100?n:null};
const canonicalKey=(date,shift)=>date+'|'+shift;
function cellPairs(headers,cells){
 const hs=Array.isArray(headers)?headers:[],vs=Array.isArray(cells)?cells:[];
 return Array.from({length:Math.max(hs.length,vs.length)},(_,i)=>({column:i+1,header:raw(hs[i]),value:raw(vs[i])}));
}
function gateMatches(p,g){
 return Boolean(g&&g.source_family===p.source_family&&
   (g.resolved_sample_date??null)===(p.document_sample_date??null)&&
   g.has_structure_error===p.has_structure_error&&g.has_formula_error===p.has_formula_error&&g.has_date_gap===p.has_date_gap&&
   g.approved_for_canonical_import===p.approved_for_canonical_import);
}
export function eligiblePlantGrains({priority,gates,facts,organizationId,sources}){
 const ps=sourceSet(priority,organizationId,sources),gs=indexRows(gates,organizationId),fs=indexRows(facts,organizationId);
 const keys=new Map();
 for(const [key,p] of ps){
  const g=gs.get(key),f=fs.get(key);
  if(p.review_queue===LAB_QUEUES[0]&&p.source_family==='planta_turno'&&gateMatches(p,g)&&g.next_action==='awaiting_canonical_source_validation'&&
    g.has_structure_error===false&&g.has_formula_error===false&&g.has_date_gap===false&&p.approved_for_canonical_import===false&&
    f?.source_family===p.source_family&&f.measurement_kind==='ley_cabeza_pct'&&dateValue(f.sample_date_candidate)===dateValue(p.document_sample_date)&&
    dateValue(p.document_sample_date)&&['A','B'].includes(f.sample_context))keys.set(canonicalKey(p.document_sample_date,f.sample_context),{date:p.document_sample_date,shift:f.sample_context});
 }
 return [...keys.values()];
}
export function projectLabReview({priority,gates,facts,organizationId,sources,canonicalRows=[],canonicalAvailable=true,sourceAvailable=true,filters}){
 const ps=sourceSet(priority,organizationId,sources),gs=indexRows(gates,organizationId),fs=sourceSet(facts,organizationId,sources);
 const canonical=new Map();
 for(const row of canonicalRows){
   if(row.organization_id!==organizationId)throw Error('LAB_CANONICAL_TENANT_MISMATCH');
   const k=canonicalKey(row.operation_date,row.shift_code);
   const values=canonical.get(k)||[];values.push(row);canonical.set(k,values);
 }
 const rows=[...ps].map(([key,p])=>{
  const g=gs.get(key),f=fs.get(key),src=sources.get(p.attachment_id);
  const consistent=gateMatches(p,g),queue=labelQueue(p.review_queue),family=labelFamily(p.source_family);
  const validFact=f&&f.source_family===p.source_family&&dateValue(f.sample_date_candidate)===dateValue(p.document_sample_date);
  const grainReady=consistent&&g.next_action==='awaiting_canonical_source_validation'&&
    !g.has_structure_error&&!g.has_formula_error&&!g.has_date_gap&&p.approved_for_canonical_import===false&&validFact;
  let comparison={state:'not_priority',canonical:null,delta:null};
  if(!consistent||!g)comparison={state:'gate_mismatch',canonical:null,delta:null};
  else if(queue===LAB_QUEUES[0]){
   if(!grainReady)comparison={state:'identity_unresolved',canonical:null,delta:null};
   else if(family!=='planta_turno')comparison={state:'grain_or_unit_unconfirmed',canonical:null,delta:null};
   else if(f.measurement_kind!=='ley_cabeza_pct'||!['A','B'].includes(f.sample_context)||!dateValue(p.document_sample_date))comparison={state:'identity_unresolved',canonical:null,delta:null};
   else if(!canonicalAvailable)comparison={state:'canonical_unavailable',canonical:null,delta:null};
   else {
    const matches=canonical.get(canonicalKey(p.document_sample_date,f.sample_context))||[];
    if(matches.length===0)comparison={state:'no_canonical_counterpart',canonical:null,delta:null};
    else if(matches.length!==1)comparison={state:'ambiguous_canonical_counterpart',canonical:null,delta:null};
    else {
     const row=matches[0],head=percent(row.head_grade),reported=percent(f.raw_measurement);
     const comparable=row.plant_validation_status==='valid'&&row.metallurgy_state==='assayed'&&head!==null&&reported!==null;
     comparison={state:comparable?'compare_exact_grain':'canonical_value_pending',canonical:{
       date:dateValue(row.operation_date),shift:raw(row.shift_code),state:raw(row.metallurgy_state),headGrade:head,
       sourceFile:raw(row.source_file),sourceRow:count(row.source_row),
     },delta:comparable?Math.round((reported-head)*1000000)/1000000:null};
    }
   }
  }
  return {key:key.split('|').slice(1).join('|'),messageId:keyId(p.message_id),attachmentId:p.attachment_id,tableIndex:p.table_index,rowIndex:p.row_index,
   sourceFamily:family,sourceArea:src.mode,documentDate:dateValue(p.document_sample_date),sentDate:dateValue(p.whatsapp_sent_date_cl),cutoffDate:dateValue(p.canonical_cutoff_date),
   queue,gateAction:raw(g?.next_action),gateConsistent:consistent,gateDateResolution:raw(g?.date_resolution),matchingRows:count(p.matching_content_rows),fingerprint:raw(p.content_fingerprint),
   flags:{formula:p.has_formula_error===true,structure:p.has_structure_error===true,dateGap:p.has_date_gap===true},
   approved:p.approved_for_canonical_import===true&&g?.approved_for_canonical_import===true,
   sampleContext:validFact?raw(f.sample_context):null,measurementKind:validFact?raw(f.measurement_kind):null,
   reportedValue:validFact?raw(f.raw_measurement):null,originalValue:validFact?raw(f.original_value):null,
   evidenceHref:src.available?'/api/produccion/whatsapp-evidence/'+encodeURIComponent(p.attachment_id)+'?mode='+src.mode:null,
   comparison,cells:cellPairs(p.headers,p.source_cells)};
 });
 const queues=LAB_QUEUES.map(key=>({key,count:rows.filter(row=>row.queue===key).length}));
 const families=LAB_FAMILIES.map(key=>({key,count:rows.filter(row=>row.sourceFamily===key).length}));
 const grains=plantGrainSummary(rows,sources);
 const filtered=rows.filter(r=>(filters.queue==='all'||r.queue===filters.queue)&&(filters.family==='all'||r.sourceFamily===filters.family)&&
  (!filters.grain||(grainEligible(r)&&r.documentDate===filters.grain.date&&r.sampleContext===filters.grain.shift)));
 filtered.sort((a,b)=>LAB_QUEUES.indexOf(a.queue)-LAB_QUEUES.indexOf(b.queue)||LAB_FAMILIES.indexOf(a.sourceFamily)-LAB_FAMILIES.indexOf(b.sourceFamily)||
   (a.documentDate||'9999-12-31').localeCompare(b.documentDate||'9999-12-31')||a.messageId.localeCompare(b.messageId,'en',{numeric:true})||
   a.attachmentId.localeCompare(b.attachmentId)||a.tableIndex-b.tableIndex||a.rowIndex-b.rowIndex);
 const pages=Math.max(1,Math.ceil(filtered.length/LAB_PAGE_SIZE)),page=Math.min(filters.page,pages);
 return {sourceAvailable,canonicalAvailable,summary:{rows:rows.length,approved:rows.filter(x=>x.approved).length,
   structuredCandidates:fs.size,structuredValidated:[...fs.values()].filter(x=>x.validated_for_official_use===true).length,
   gateMismatch:rows.filter(x=>!x.gateConsistent).length},grainSummary:grains,queues,families,filteredCount:filtered.length,page,pages,
   pageSize:LAB_PAGE_SIZE,rows:filtered.slice((page-1)*LAB_PAGE_SIZE,page*LAB_PAGE_SIZE)};
}

export function attachLabPageDetails(result,details,org){
 const index=indexRows(details,org);
 return {...result,rows:result.rows.map(row=>{
  const exact=[org,row.messageId,row.attachmentId,row.tableIndex,row.rowIndex].join('|');
  const source=index.get(exact);
  if(!source||source.content_fingerprint!==row.fingerprint)throw Error('LAB_SOURCE_VERSION_CHANGED');
  return {...row,cells:cellPairs(source.headers,source.source_cells)};
 })};
}

// The queue counts documentary rows. This projection counts distinct verified
// date/shift identities strictly within the authorized plant-head review queue.
// Never average candidate values or claim a source row is an official assay.
const grainStates=['canonical_unavailable','ambiguous_canonical_counterpart','no_canonical_counterpart','canonical_value_pending','compare_exact_grain'];
function grainEligible(row){
 return row.queue===LAB_QUEUES[0]&&row.sourceFamily==='planta_turno'&&row.measurementKind==='ley_cabeza_pct'&&
  dateValue(row.documentDate)&&['A','B'].includes(row.sampleContext)&&grainStates.includes(row.comparison.state);
}
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/i.test(value)?value.toLowerCase():null;
export function plantGrainSummary(rows,sources=new Map()){
 const map=new Map(),originals=new Map(),attachments=new Set();
 let unverifiedRows=0;
 for(const row of rows){
  if(!grainEligible(row))continue;
  const key=canonicalKey(row.documentDate,row.sampleContext);
  const g=map.get(key)??{date:row.documentDate,shift:row.sampleContext,candidateRows:0,missingValues:0,values:new Set(),states:new Set(),hashValues:new Map(),unverifiedRows:0};
  g.candidateRows++; g.states.add(row.comparison.state);
  const value=percent(row.reportedValue);if(value===null)g.missingValues++;else g.values.add(value);
  attachments.add(row.attachmentId);
  const hash=digest(sources.get(row.attachmentId)?.sha256);
  if(!hash){g.unverifiedRows++;unverifiedRows++;}
  else{
   const values=g.hashValues.get(hash)??new Set();if(value!==null)values.add(value);g.hashValues.set(hash,values);
   const original=originals.get(hash)??{rows:0,grains:new Set(),attachments:new Set(),conflictGrains:new Set(),readings:new Map(),href:null,mediaKind:null,plant:false};
   original.rows++;original.grains.add(key);original.attachments.add(row.attachmentId);
   if(values.size>1)original.conflictGrains.add(key);
   const report=original.readings.get(key)??{values:new Map(),missing:0};
   if(value===null)report.missing++;else report.values.set(value,(report.values.get(value)??0)+1);
   original.readings.set(key,report);
   // Keep one already-authorized link per content hash. Prefer the Planta
   // copy when available; never send digest, locator or private storage URL.
   if(row.evidenceHref&&(!original.href||(row.sourceArea==='plant'&&!original.plant)||
      (original.plant===(row.sourceArea==='plant')&&row.evidenceHref<original.href))){
     original.href=row.evidenceHref;original.plant=row.sourceArea==='plant';
     const mime=sources.get(row.attachmentId)?.mimeType;
     original.mediaKind=['image/jpeg','image/png','image/webp'].includes(mime)?'image':mime==='video/mp4'?'video':null;
   }
   originals.set(hash,original);
  }
  map.set(key,g);
 }
 const groups=[...map.values()].map(({values,states,hashValues,...g})=>({...g,reportedVariants:values.size,
  state:grainStates.find(s=>states.has(s)),originalCount:hashValues.size,
  sameOriginalConflict:[...hashValues.values()].some(v=>v.size>1)})).sort((a,b)=>a.date.localeCompare(b.date)||a.shift.localeCompare(b.shift));
 const originalList=[...originals.entries()].sort((a,b)=>{
   const aa=[...a[1].grains].sort()[0],bb=[...b[1].grains].sort()[0];
   return aa.localeCompare(bb)||a[0].localeCompare(b[0]);
 }).map(([,o],i)=>({number:i+1,rows:o.rows,attachmentCount:o.attachments.size,turns:o.grains.size,
    firstDate:[...o.grains].sort()[0].split('|')[0],lastDate:[...o.grains].sort().at(-1).split('|')[0],
    conflictGrains:[...o.conflictGrains].sort().map(key=>{
      const [date,shift]=key.split('|'),r=o.readings.get(key);
      return {date,shift,variants:[...r.values.entries()].sort((a,b)=>a[0]-b[0]).map(([value,rows])=>({value,rows})),missingValues:r.missing};
    }),href:o.href,mediaKind:o.mediaKind}));
 return {groups,turns:groups.length,days:new Set(groups.map(g=>g.date)).size,candidateRows:groups.reduce((sum,g)=>sum+g.candidateRows,0),
  missingCounterpart:groups.filter(g=>g.state==='no_canonical_counterpart').length,
  comparable:groups.filter(g=>g.state==='compare_exact_grain').length,
  pending:groups.filter(g=>!['no_canonical_counterpart','compare_exact_grain'].includes(g.state)).length,
  originals:{count:originalList.length,attachmentCount:attachments.size,accessible:originalList.filter(o=>o.href!==null).length,
    unverifiedRows,conflictTurns:groups.filter(g=>g.sameOriginalConflict).length,items:originalList}};
}

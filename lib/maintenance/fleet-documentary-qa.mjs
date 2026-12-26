// Read-only documentary QA. This projection never promotes a report, changes
// identity, writes a meter, or certifies a maintenance plan.
const DAY=86400000;
const SHA=/^[a-f0-9]{64}$/;
const finite=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^[-+]?\d+(?:\.\d+)?$/.test(v.trim())&&Number.isFinite(Number(v))?Number(v):null;
const str=v=>typeof v==='string'&&v.trim()?v.trim():null;
const norm=v=>(str(v)||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').toLowerCase();
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;const n=Date.parse(v+'T00:00:00Z');return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===v?n:null;};
const todayAt=now=>date(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)));
const validSource=r=>r?.review_status==='needs_review'&&r.official_meter_written===false&&r.evidence_status==='email_workbook_no_meter_photo'&&str(r.source_manifest_id)&&SHA.test(r.source_file_sha256||'')&&str(r.source_sheet)&&Number.isSafeInteger(r.source_row)&&r.source_row>0&&str(r.asset_name_raw)&&str(r.mine_name);
const STATUS=['contradiction','identity_pending','not_applicable','evidence_verified','review'];
const empty=()=>Object.fromEntries(STATUS.map(k=>[k,0]));
const sourceKey=r=>JSON.stringify([r.source_manifest_id,r.source_file_sha256,r.source_sheet,r.source_row]);
const printedKey=r=>JSON.stringify([norm(r.mine_name),norm(r.asset_name_raw),r.report_date]);
const nums=['meter_value','previous_meter_value','maintenance_interval','last_maintenance_meter','next_maintenance_meter'];
const unitOf=r=>{
 const u=norm(r.meter_unit);
 return ['h','hora','horas','hr','hrs','hour','hours','horometro'].includes(u)?'h':['km','kilometro','kilometros','kilometer','kilometers'].includes(u)?'km':u==='anual'?'annual':null;
};
const signature=r=>JSON.stringify([unitOf(r),...nums.map(k=>finite(r[k])),r.previous_meter_date??null,norm(r.reported_equipment_status)]);
function manifestMatch(row,m){
 return !!m&&m.id===row.source_manifest_id&&m.source_sha256===row.source_file_sha256&&m.source_cutoff_date===row.report_date&&m.download_state==='downloaded'&&m.ingest_state==='staged'&&['maintenance_equipment','maintenance_daily_report'].includes(m.domain)&&Number.isSafeInteger(m.attachment_index)&&m.attachment_index>=0;
}
const validGmailId=v=>typeof v==='string'&&/^[a-fA-F0-9]{8,64}$/.test(v);
export function documentaryManifestIds(linked,unlinked,now){
 if(!Array.isArray(linked)||!Array.isArray(unlinked))return [];
 const today=todayAt(now);
 return [...new Set([...linked,...unlinked].filter(r=>validSource(r)&&date(r.report_date)!==null&&date(r.report_date)>=today-30*DAY&&date(r.report_date)<=today).map(r=>r.source_manifest_id))];
}
function checkRow(r,conflict,matched,verified){
 const unit=unitOf(r),reason=String(r.review_reason||'');
 const [meter,previous,interval,last,next]=nums.map(k=>finite(r[k]));
 const priorDate=date(r.previous_meter_date),reportDate=date(r.report_date);
 const flags=[];
 if(conflict)flags.push('version_conflict');
 if(/METER_BLOCKED/i.test(reason)||/hor[oó]metro.{0,30}(?:malo|no funciona|dañado|defectuoso|inoperativo)|sin\s+hor[oó]metro/i.test(String(r.reported_issue||'')))flags.push('meter_blocked');
 if(nums.some(k=>finite(r[k])!==null&&finite(r[k])<0)||interval===0)flags.push('invalid_number');
 if(unit!=='annual'&&meter!==null&&previous!==null&&meter<previous)flags.push('regressive_meter');
 if(unit!=='annual'&&meter!==null&&last!==null&&last>meter)flags.push('last_after_current');
 if(priorDate!==null&&priorDate>reportDate)flags.push('future_prior_date');
 if(unit!=='annual'&&next!==null&&last!==null&&interval!==null&&Math.abs(next-(last+interval))>0.000001)flags.push('plan_conflict');
 if(/IDENTITY_BLOCKED/i.test(reason)&&/patente.*(?:CC|centro de costo).*(?:discrep|conflict|ambigu)/i.test(reason))flags.push('identity_conflict');
 const identityPending=!str(r.candidate_asset_id)||/IDENTITY_BLOCKED/i.test(reason);
 if(flags.length)return {status:'contradiction',flags,identityPending};
 if(identityPending)return {status:'identity_pending',flags:['identity_pending'],identityPending};
 if(unit==='annual')return {status:'not_applicable',flags:['annual_meter_not_applicable'],identityPending};
 const pending=[];
 if(!unit||[meter,previous,interval,last,next].some(v=>v===null)||priorDate===null)pending.push('missing_fields');
 if(/PLAN_REVIEW|CACHE_DISCREPANCY|DATE_REVIEW|SAFETY_REVIEW/i.test(reason))pending.push('reported_review');
 if(!matched)pending.push('manifest_pending');
 else if(!verified)pending.push('original_hash_pending');
 if(pending.length)return {status:'review',flags:pending,identityPending};
 // Original attachment receipt + mechanically consistent staging fields;
 // this is NOT a field-level re-transcription or physical meter validation.
 return {status:'evidence_verified',flags:[],identityPending};
}
export function buildDocumentaryQA(linked,unlinked,manifests,now){
 if(unlinked===undefined)return {state:'scope_limited',summary:null,documents:[]};
 if(!Array.isArray(linked)||!Array.isArray(unlinked)||!Array.isArray(manifests))return {state:'partial',summary:null,documents:[]};
 const today=todayAt(now),rows=[],seen=new Set(),byPrinted=new Map(),byManifest=new Map();
 let incomplete=false;
 for(const m of manifests){
  if(byManifest.has(m.id)){incomplete=true;byManifest.set(m.id,null);}else byManifest.set(m.id,m);
 }
 for(const r of [...linked,...unlinked]){
  const d=date(r.report_date);
  if(d===null){incomplete=true;continue;}
  if(d<today-30*DAY||d>today)continue;
  if(!validSource(r)){incomplete=true;continue;}
  const k=sourceKey(r);
  if(seen.has(k)){incomplete=true;continue;}
  seen.add(k);rows.push(r);const group=byPrinted.get(printedKey(r))||[];group.push(r);byPrinted.set(printedKey(r),group);
 }
 // Do not display a complete classification when the source set is ambiguous.
 if(incomplete)return {state:'partial',summary:null,documents:[]};
 const conflict=new Set();
 for(const group of byPrinted.values()){
  const byFile=new Map();
  for(const r of group){const n=byFile.get(r.source_file_sha256)||[];n.push(r);byFile.set(r.source_file_sha256,n);}
  if([...byFile.values()].some(v=>v.length>1)||(byFile.size>1&&new Set(group.map(signature)).size>1))for(const r of group)conflict.add(sourceKey(r));
 }
 const counts=empty(),docs=new Map();let identityPending=0,originalsPending=0;
 for(const r of rows){
  const m=byManifest.get(r.source_manifest_id),matched=manifestMatch(r,m),verified=matched&&m.sender_verified===true&&m.original_hash_verified===true&&finite(m.source_size_bytes)>0;
  if(!matched)incomplete=true;
  const c=checkRow(r,conflict.has(sourceKey(r)),matched,verified);
  counts[c.status]++;if(c.identityPending)identityPending++;if(!verified)originalsPending++;
  // A conflicting manifest/hash or report day must remain a distinct document.
  const key=JSON.stringify([r.source_manifest_id,r.source_file_sha256,r.report_date,r.mine_name]);
  const d=docs.get(key)||{key,date:r.report_date,mine:r.mine_name,filename:matched?str(m.filename):null,hash:r.source_file_sha256,originalVerified:verified,
    // A trusted fixed Gmail host and an opaque valid provider ID. The link
    // does not grant access; the user's own mailbox permissions still apply.
    originalUrl:matched&&validGmailId(m.gmail_message_id)?'https://mail.google.com/mail/u/0/#all/'+m.gmail_message_id:null,rowCount:0,counts:empty(),rows:[]};
  d.rowCount++;d.counts[c.status]++;
  if(d.rows.length<500)d.rows.push({sheet:r.source_sheet,row:r.source_row,status:c.status,flags:c.flags,identityPending:c.identityPending});
  docs.set(key,d);
 }
 const rank=Object.fromEntries(STATUS.map((s,i)=>[s,i]));
 const documents=[...docs.values()].sort((a,b)=>b.counts.contradiction-a.counts.contradiction||b.date.localeCompare(a.date)||a.key.localeCompare(b.key)).map(d=>({...d,rows:d.rows.sort((a,b)=>rank[a.status]-rank[b.status]||a.row-b.row)}));
 return {state:incomplete?'partial':'complete',summary:{rowCount:rows.length,documentCount:documents.length,counts,identityPending,originalsPending},documents};
}

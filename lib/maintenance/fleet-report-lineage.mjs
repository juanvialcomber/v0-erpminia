// Evidence-only comparison of original workshop report versions. Nothing here
// updates canonical identity, official meters, maintenance plans or availability.
const SHA=/^[0-9a-f]{64}$/;
const exactText=value=>typeof value==='string'&&value.trim()?value.trim().replace(/\s+/g,' '):null;
const normalized=value=>exactText(value)?.toLocaleLowerCase('es-CL')??null;
const finite=value=>(typeof value==='number'||typeof value==='string'&&value.trim())&&Number.isFinite(Number(value))?Number(value):null;
const dayMs=86400000;
const isoDate=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value?d.getTime():null;
};
const instant=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(value)||isoDate(value.slice(0,10))===null)return null;
  const n=Date.parse(value);return Number.isFinite(n)?n:null;
};
function unit(value){
  const t=normalized(value);
  if(['h','hora','horas','hr','hrs','hour','hours','horómetro','horometro'].includes(t))return 'h';
  if(['km','kilometro','kilómetro','kilometros','kilómetros','kilometer','kilometers'].includes(t))return 'km';
  return null;
}
function eligible(row,today){
  const d=isoDate(row?.report_date);
  return row?.official_meter_written===false&&row.review_status==='needs_review'&&row.evidence_status==='email_workbook_no_meter_photo'
    && d!==null&&d<=today&&d>=today-30*dayMs&&exactText(row.source_manifest_id)&&SHA.test(row.source_file_sha256||'')
    && exactText(row.asset_name_raw)&&exactText(row.mine_name)&&exactText(row.source_sheet)&&Number.isSafeInteger(row.source_row)&&row.source_row>0;
}
const rowKey=row=>JSON.stringify([normalized(row.mine_name),normalized(row.asset_name_raw),row.report_date,exactText(row.source_sheet),row.source_row]);
const sourceKey=row=>JSON.stringify([row.source_manifest_id,row.source_file_sha256,row.source_sheet,row.source_row]);
const signature=row=>JSON.stringify([unit(row.meter_unit),finite(row.meter_value),finite(row.next_maintenance_meter),finite(row.last_maintenance_meter),finite(row.maintenance_interval),normalized(row.reported_equipment_status)]);
// Exact same printed identity, site, internal report date, sheet and row. This
// groups evidence only; a matching printed name is NOT a canonical asset match.
export function workshopLineageGroups(rows,now){
  const today=isoDate(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)));
  const groups=new Map(),duplicate=new Set();
  for(const row of rows){
    if(!eligible(row,today))continue;
    const k=rowKey(row),values=groups.get(k)||new Map(),ref=sourceKey(row);
    // Fail closed on two different representations of the same source row.
    if(values.has(ref)&&JSON.stringify([signature(values.get(ref)),values.get(ref).candidate_asset_id])!==JSON.stringify([signature(row),row.candidate_asset_id]))duplicate.add(k);
    values.set(ref,row);groups.set(k,values);
  }
  return {ambiguous:duplicate.size>0,groups:[...groups.entries()]
    .filter(([k,values])=>!duplicate.has(k)&&new Set([...values.values()].map(r=>r.source_file_sha256)).size>1&&new Set([...values.values()].map(signature)).size>1)
    .sort(([a],[b])=>a.localeCompare(b,'es')).map(([key,values])=>({key,rows:[...values.values()]}))};
}
function manifestFor(row,byId,now){
  const m=byId.get(row.source_manifest_id);
  if(!m||m.source_sha256!==row.source_file_sha256||!Number.isSafeInteger(m.attachment_index)||m.attachment_index<0||m.download_state!=='downloaded')return null;
  const at=instant(m.email_sent_at);
  return at!==null&&at<=now?m:null;
}
function pairBlockers(before,after,previous,current){
  // Only trusted manifest evidence is examined. Absence or ambiguity remains
  // actionable, without interpreting the email or setting verification flags.
  const p=previous?.source_profile,c=current?.source_profile;
  const blockers=[];
  if(p?.sender_verified!==true||c?.sender_verified!==true)blockers.push('sender');
  if(p?.original_gmail_attachment_hash_verified!==true||c?.original_gmail_attachment_hash_verified!==true)blockers.push('attachment');
  if(!exactText(p?.gmail_thread_id)||p?.gmail_thread_id!==c?.gmail_thread_id||
      !exactText(previous.gmail_message_id)||!exactText(current.gmail_message_id)||
      previous.gmail_message_id===current.gmail_message_id||instant(previous.email_sent_at)>=instant(current.email_sent_at))blockers.push('thread_order');
  if(!SHA.test(c?.message_evidence_sha256||''))blockers.push('message_evidence');
  const receipts=c?.workshop_correction_evidence_v1;
  const matches=Array.isArray(receipts)&&receipts.length<=300?receipts.filter(e=>e&&e.review_status==='reviewed'&&e.declaration==='explicit_correction'&&
    e.predecessor_manifest_id===before.source_manifest_id&&e.predecessor_file_sha256===before.source_file_sha256&&
    e.corrected_file_sha256===after.source_file_sha256&&e.gmail_thread_id===c.gmail_thread_id&&
    e.predecessor_gmail_message_id===previous.gmail_message_id&&e.corrected_gmail_message_id===current.gmail_message_id&&
    SHA.test(e.correction_message_evidence_sha256||'')&&e.correction_message_evidence_sha256===c.message_evidence_sha256&&
    e.mine_name===after.mine_name&&e.asset_name_raw===after.asset_name_raw&&e.report_date===after.report_date&&
    e.source_sheet===after.source_sheet&&e.source_row===after.source_row):[];
  if(matches.length!==1)blockers.push('review_receipt');
  return blockers;
}
export function buildWorkshopLineage(linked,unlinked,manifests,now){
  if(unlinked===undefined)return {state:'scope_limited',cases:[]};
  const {groups,ambiguous}=workshopLineageGroups([...(linked||[]),...(unlinked||[])],now);
  let partial=linked===null||unlinked===null||ambiguous;
  const byId=new Map();
  for(const manifest of manifests||[]){
    if(byId.has(manifest.id)){byId.set(manifest.id,null);partial=true;}else byId.set(manifest.id,manifest);
  }
  const cases=groups.map(({key,rows})=>{
    const identityCandidates=new Set(rows.map(r=>r.candidate_asset_id).filter(Boolean));
    const values=rows.map(row=>{
      const manifest=manifestFor(row,byId,now);
      if(!manifest)partial=true;
      return {row,manifest,at:manifest?instant(manifest.email_sent_at):null};
    }).sort((a,b)=>(a.at??Infinity)-(b.at??Infinity)||sourceKey(a.row).localeCompare(sourceKey(b.row)));
    const sameMeter=new Set(rows.map(r=>JSON.stringify([unit(r.meter_unit),finite(r.meter_value)]))).size===1&&rows.every(r=>unit(r.meter_unit)&&finite(r.meter_value)!==null&&finite(r.meter_value)>=0);
    const samePlan=new Set(rows.map(r=>JSON.stringify([finite(r.next_maintenance_meter),finite(r.last_maintenance_meter),finite(r.maintenance_interval)]))).size===1&&rows.every(r=>finite(r.next_maintenance_meter)!==null&&finite(r.next_maintenance_meter)>=0);
    const statusConflict=new Set(rows.map(r=>normalized(r.reported_equipment_status))).size>1&&rows.every(r=>normalized(r.reported_equipment_status));
    const candidate=sameMeter&&samePlan&&statusConflict&&identityCandidates.size<=1;
    // A receipt binds exactly two versions. A third version, duplicate evidence,
    // incomplete query or competing identity means no automatic direction.
    const missingEvidence=[];
    if(candidate){
      if(values.length!==2)missingEvidence.push('exact_pair');
      if(!values.every(v=>v.manifest))missingEvidence.push('original_manifest');
      if(!missingEvidence.length)missingEvidence.push(...pairBlockers(values[0].row,values[1].row,values[0].manifest,values[1].manifest));
    }
    const reviewed=candidate&&!missingEvidence.length;
    const state=identityCandidates.size>1?'identity_conflict':!sameMeter?'reading_conflict':candidate?'candidate_correction':'report_conflict';
    return {key,name:rows[0].asset_name_raw,mine:rows[0].mine_name,date:rows[0].report_date,
      state,reviewed,missingEvidence,identityReviewRequired:rows.some(r=>!r.candidate_asset_id)||identityCandidates.size>1,
      versions:values.map(({row,manifest})=>({manifestId:row.source_manifest_id,fileSha256:row.source_file_sha256,sourceSheet:row.source_sheet,sourceRow:row.source_row,
        sentAt:manifest?.email_sent_at??null,status:exactText(row.reported_equipment_status),unit:unit(row.meter_unit),meter:finite(row.meter_value),
        target:finite(row.next_maintenance_meter),linked:Boolean(row.candidate_asset_id)}))};
  });
  return {state:partial?'partial':'complete',cases:cases.map(({reviewed,...rest})=>({...rest,missingEvidence:rest.state==='candidate_correction'&&partial?[...rest.missingEvidence,'source_completeness']:rest.missingEvidence,state:reviewed&&!partial?'documented_correction':rest.state}))};
}

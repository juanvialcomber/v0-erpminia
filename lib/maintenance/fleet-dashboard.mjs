import { buildDocumentaryQA, documentaryManifestIds } from './fleet-documentary-qa.mjs';
import { buildWorkshopLineage, workshopLineageGroups } from './fleet-report-lineage.mjs';
const finite = value => typeof value === 'number' ? (Number.isFinite(value) ? value : null) :
  typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
const time = (value, dateOnlyAllowed=false) => {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return null;
  if(value.length===10&&!dateOnlyAllowed)return null;
  const calendar=new Date(value.slice(0,10)+'T00:00:00Z');
  if(!Number.isFinite(calendar.getTime())||calendar.toISOString().slice(0,10)!==value.slice(0,10))return null;
  const ms=Date.parse(value);
  return Number.isFinite(ms)?ms:null;
};
const day = 24 * 60 * 60 * 1000;
export const SOURCE_LIMIT = 1000;
export const ASSET_CHUNK = 100;

export function isFleetVehicle(asset) {
  const identity = [asset.asset_type, asset.category, asset.name, asset.asset_code, asset.license_plate]
    .filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return Boolean(asset.license_plate) || /(vehiculo|camion|camioneta|pickup|bus|furgon|tractor|tolva|aljibe|minibus)/.test(identity);
}

// Never interpret an incomplete query as an empty source.
export function completeRows(result) {
  return result && !result.error && Array.isArray(result.data) &&
    Number.isInteger(result.count) && result.count === result.data.length && result.count <= SOURCE_LIMIT
    ? result.data : null;
}

function rowsByAsset(rows, key) {
  if (rows === null) return null;
  const grouped = new Map();
  for (const row of rows) {
    const id = row[key];
    if (typeof id !== 'string' || !id) continue;
    const matches = grouped.get(id) || [];
    matches.push(row);
    grouped.set(id, matches);
  }
  return grouped;
}
function one(grouped, id) {
  const matches = grouped?.get(id) || [];
  return matches.length === 1 ? matches[0] : null;
}
function availability(grouped, id) {
  const row = one(grouped,id);
  const pct = finite(row?.availability_pct), minutes = finite(row?.scheduled_minutes_30d), days = finite(row?.availability_days_30d);
  return grouped===null ? {state:'unavailable', pct:null, days:null, asOf:null} :
    row?.availability_evidence_status==='observed_30d' && pct!==null && pct>=0 && pct<=100 &&
    minutes!==null && minutes>0 && days!==null && Number.isInteger(days) && days>0 && time(row.last_availability_date,true)!==null
      ? {state:'observed',pct,days,asOf:row.last_availability_date} :
        {state:'unknown',pct:null,days:null,asOf:null};
}
function preventive(grouped, id) {
  if (grouped===null) return {state:'unavailable',overdue:null,unknown:null,nextHours:null};
  const rows=grouped.get(id)||[];
  if (!rows.length) return {state:'not_configured',overdue:0,unknown:0,nextHours:null};
  const overdue=rows.filter(row=>row.hour_status==='overdue').length;
  const pending=rows.filter(row=>row.hour_status==='pending' && finite(row.remaining_hours)!==null && finite(row.remaining_hours)>0);
  const unknown=rows.length-overdue-pending.length;
  const nextHours=pending.length?Math.min(...pending.map(row=>finite(row.remaining_hours))):null;
  return {state:overdue?'overdue':unknown?'review': 'pending',overdue,unknown,nextHours};
}
function calendarPreventive(grouped,id,now) {
  if(grouped===null)return {state:'unavailable',overdue:null,upcoming:null,unknown:null,nextDate:null};
  const rows=(grouped.get(id)||[]).filter(row=>finite(row.frequency_days)>0 || row.next_scheduled_date!=null);
  if(!rows.length)return {state:'not_configured',overdue:0,upcoming:0,unknown:0,nextDate:null};
  const today=time(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)),true);
  const dated=rows.filter(row=>typeof row.next_scheduled_date==='string'&&row.next_scheduled_date.length===10&&time(row.next_scheduled_date,true)!==null);
  const overdue=dated.filter(row=>time(row.next_scheduled_date,true)<today).length;
  const upcoming=dated.filter(row=>time(row.next_scheduled_date,true)>=today&&time(row.next_scheduled_date,true)<=today+30*day).length;
  const unknown=rows.length-dated.length;
  const next=dated.filter(row=>time(row.next_scheduled_date,true)>=today).map(row=>row.next_scheduled_date).sort()[0]||null;
  return {state:overdue?'overdue':unknown?'review':upcoming?'upcoming':'scheduled',overdue,upcoming,unknown,nextDate:next};
}
const isOpenOrder = row => typeof row.status==='string' && row.status.trim() &&
  !['completed','closed','cancelled','canceled'].includes(row.status.trim().toLowerCase());
function documented(grouped,id,now) {
  if(grouped===null)return {state:'unavailable',total:null,expired:null,upcoming:null,review:null,nextExpiry:null};
  const rows=grouped.get(id)||[];
  if(!rows.length)return {state:'not_registered',total:0,expired:0,upcoming:0,review:0,nextExpiry:null};
  const valid=rows.filter(row=>row.status==='active'&&time(row.valid_until)!==null);
  const expired=valid.filter(row=>time(row.valid_until)<now).length;
  const upcoming=valid.filter(row=>time(row.valid_until)>=now && time(row.valid_until)<=now+30*day).length;
  const review=rows.length-valid.length;
  const dates=valid.filter(row=>time(row.valid_until)>=now).sort((a,b)=>time(a.valid_until)-time(b.valid_until));
  return {state:expired?'expired':upcoming?'upcoming':review?'review':'registered_current',total:rows.length,expired,upcoming,review,nextExpiry:dates[0]?.valid_until||null};
}
function explicitUnit(value) {
  const unit=String(value||'').trim().toLowerCase();
  if(['h','hora','horas','hour','hours','hr','hrs','horometro','horómetro'].includes(unit))return 'h';
  if(['km','kilometro','kilómetro','kilometros','kilómetros','kilometer','kilometers'].includes(unit))return 'km';
  return null;
}
function meter(grouped,runtime,id,now) {
  if(grouped===null)return {state:'unavailable',value:null,unit:null,at:null};
  const input=grouped.get(id)||[];
  const readings=input.map(row=>({unit:explicitUnit(row.meter_unit),value:finite(row.meter_value),at:row.recorded_at,ms:time(row.recorded_at)}))
    .filter(r=>r.unit&&r.value!==null&&r.value>=0&&r.ms!==null&&r.ms<=now)
    .sort((a,b)=>b.ms-a.ms);
  const latest=readings[0];
  const base=one(runtime,id);
  if(!latest)return {state:finite(base?.latest_meter_hours)!==null?'unit_unknown':'unknown',value:null,unit:null,at:null};
  const sameTime=readings.filter(r=>r.ms===latest.ms);
  if(sameTime.some(r=>r.unit!==latest.unit||r.value!==latest.value))return {state:'unknown',value:null,unit:null,at:null};
  const sequence=readings.filter(r=>r.unit===latest.unit);
  for(let i=1;i<sequence.length;i++){
    if(sequence[i].ms===sequence[i-1].ms&&sequence[i].value!==sequence[i-1].value ||
      sequence[i].ms<sequence[i-1].ms&&sequence[i].value-sequence[i-1].value>1)return {state:'unknown',value:null,unit:null,at:null};
  }
  // Runtime summary reports hours by column name, but no explicit unit
  // accompanies individual vehicle observations. Use dated planning evidence
  // with an explicit unit; don't infer units or convert between h and km.
  return {state:'recorded',value:latest.value,unit:latest.unit,at:latest.at};
}
function reportedEmail(grouped,id,now) {
  const empty=state=>({state,reportDate:null,unit:null,value:null,interval:null,lastMaintenance:null,nextMaintenance:null,reportedStatus:null,reportedWork:null,reportedIssue:null,sourceRow:null,sourceSheet:null,cacheVariance:false,remaining:null,allReportsOverdue:false});
  if(grouped===null)return empty('unavailable');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
  const rows=(grouped.get(id)||[]).filter(r=>r.review_status==='needs_review'&&r.official_meter_written===false&&r.evidence_status==='email_workbook_no_meter_photo'&&typeof r.source_manifest_id==='string'&&r.source_manifest_id&&typeof r.source_file_sha256==='string'&&/^[a-f0-9]{64}$/i.test(r.source_file_sha256)&&typeof r.source_sheet==='string'&&r.source_sheet&&Number.isInteger(r.source_row)&&r.source_row>0);
  if(!rows.length)return empty('not_reported');
  const dated=rows.filter(r=>typeof r.report_date==='string'&&r.report_date.length===10&&time(r.report_date,true)!==null&&r.report_date<=today).sort((a,b)=>b.report_date.localeCompare(a.report_date));
  if(!dated.length)return empty('review');
  const clean=value=>typeof value==='string'&&value.trim()?value.trim().slice(0,300):null;
  const nonnegative=value=>{const n=finite(value);return n!==null&&n>=0?n:null;};
  const asReport=r=>{
    const unit=explicitUnit(r.meter_unit);
    const blocked=/METER_BLOCKED/i.test(r.review_reason||'');
    const planReview=blocked||/PLAN_REVIEW/i.test(r.review_reason||'');
    const cacheVariance=/CACHE_DISCREPANCY/i.test(r.review_reason||'');
    const interval=unit&&!planReview?nonnegative(r.maintenance_interval):null;
    const lastMaintenance=unit&&!planReview?nonnegative(r.last_maintenance_meter):null;
    const rawNext=nonnegative(r.next_maintenance_meter);
    const recomputed=interval!==null&&interval>0&&lastMaintenance!==null&&Number.isFinite(lastMaintenance+interval)?lastMaintenance+interval:null;
    const nextMaintenance=unit&&!planReview?(cacheVariance?(recomputed!==null&&rawNext===recomputed?recomputed:null):rawNext):null;
    const value=unit&&!blocked?nonnegative(r.meter_value):null;
    const remaining=nextMaintenance!==null&&recomputed===nextMaintenance&&value!==null?nextMaintenance-value:null;
    return {reportDate:r.report_date,unit,value,
      interval,lastMaintenance,nextMaintenance,cacheVariance,remaining,reportedStatus:clean(r.reported_equipment_status),reportedWork:clean(r.reported_work),reportedIssue:clean(r.reported_issue)};
  };
  const latest=dated[0], report=asReport(latest);
  // Do not choose between contradictory reports on the same calendar date.
  const sameDate=dated.filter(r=>r.report_date===latest.report_date);
  if(sameDate.some(r=>JSON.stringify(asReport(r))!==JSON.stringify(report))){
    // Retain the conflict and withhold its disputed meter/saldo. A shared
    // overdue conclusion is permitted only when ALL rows carry the same
    // explicit unit and validated target, with no blocking review flag.
    const reports=sameDate.map(asReport);
    const allRawSameDate=(grouped.get(id)||[]).filter(r=>r.report_date===latest.report_date);
    const allReportsOverdue=reports.length>1&&allRawSameDate.length===sameDate.length&&sameDate.every(r=>!/METER_BLOCKED|PLAN_REVIEW|DATE_REVIEW|IDENTITY_BLOCKED|hor[oó]metro\s+malo/i.test(r.review_reason||''))&&reports.every(r=>r.unit&&r.unit===report.unit&&r.nextMaintenance!==null&&r.nextMaintenance===report.nextMaintenance&&r.remaining!==null&&r.remaining<=0);
    return {...empty('conflict'),reportDate:latest.report_date,allReportsOverdue};
  }
  return {state:'pending_validation',...report,allReportsOverdue:false,sourceRow:latest.source_row,sourceSheet:latest.source_sheet.slice(0,100)};
}
// Parse only a unique exact vehicle plate plus explicit facts on that same line.
// No message text, sender or group id is returned to the fleet screen.
const plateKey=value=>String(value||'').trim().toUpperCase().replace(/[- ]/g,'');
const explicitStatus=value=>{
  const s=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const out=/\bfuera de servicio\b|\bf\s*\/\s*s\b|\bno operativ[oa]\b|\binoperativ[oa]\b/.test(s);
  const operative=/\boperativ[oa]\b/.test(s.replace(/\bno operativ[oa]\b/g,''));
  return out===operative?null:out?'Fuera de servicio':'Operativo';
};
function whatsappFacts(line){
  const status=explicitStatus(line);
  const meters=[...line.matchAll(/(?<![\d.,])([0-9]{1,3}(?:\.[0-9]{3})+|[0-9]+)\s*(km|h)\b/gi)];
  const facts=meters.map(m=>({value:Number(m[1].replace(/\./g,'')),unit:m[2].toLowerCase()}));
  const consistent=facts.length&&facts.every(m=>Number.isSafeInteger(m.value)&&m.value>=0&&m.unit===facts[0].unit&&m.value===facts[0].value);
  const meter=consistent?facts[0]:null;
  if(!status&&!meter)return null;
  return {status,value:meter?.value??null,unit:meter?.unit??null};
}
export function projectFleetWhatsapp(assets,messages,now){
  if(messages===null)return null;
  const plates=new Map();
  for(const asset of assets){const plate=plateKey(asset.license_plate);if(!plate)continue;const ids=plates.get(plate)||[];ids.push(asset.id);plates.set(plate,ids);}
  const rows=[];
  for(const message of messages){
    const ms=time(message.occurred_at);
    if(ms===null||ms>now||ms<now-7*day||!Number.isSafeInteger(Number(message.id))||Number(message.id)<=0||typeof message.body!=='string')continue;
    for(const line of message.body.split(/\r?\n/)){
      // Avoid guessing a location or unit from surrounding text. Skip
      // quotations, forwarded labels and lines mentioning multiple plates.
      if(!line.trim()||line.length>500||/^\s*>|\b(?:reenviado|forwarded|copia de)\b/i.test(line))continue;
      const found=[...line.toUpperCase().matchAll(/\b(?:[A-Z]{4}[- ]?\d{2}|[A-Z]{2}[- ]?\d{4})\b/g)].map(x=>plateKey(x[0]));
      const unique=[...new Set(found)];
      if(unique.length!==1||plates.get(unique[0])?.length!==1)continue;
      const facts=whatsappFacts(line);
      if(!facts)continue;
      rows.push({asset_id:plates.get(unique[0])[0],messageId:String(message.id),at:message.occurred_at,ms,...facts});
    }
  }
  const result=[];
  for(const [id,matches] of rowsByAsset(rows,'asset_id')){
    matches.sort((a,b)=>b.ms-a.ms||b.messageId.localeCompare(a.messageId));
    const latest=matches[0], fingerprint=r=>JSON.stringify([r.status,r.value,r.unit]);
    if(matches.filter(r=>r.ms===latest.ms).some(r=>fingerprint(r)!==fingerprint(latest))){result.push({asset_id:id,state:'conflict'});continue;}
    const repeats=matches.filter(r=>fingerprint(r)===fingerprint(latest));
    const earliest=repeats[repeats.length-1];
    result.push({asset_id:id,state:'reported',status:latest.status,value:latest.value,unit:latest.unit,
      firstReportedAt:earliest.at,lastReportedAt:latest.at,messageId:latest.messageId,firstMessageId:earliest.messageId,repeated:repeats.some(r=>r.messageId!==latest.messageId)});
  }
  return result;
}
function whatsappForVehicle(grouped,id,email,meter){
  if(grouped===null)return {state:'unavailable'};
  const w=one(grouped,id);
  if(!w)return {state:'not_reported'};
  if(w.state!=='reported')return {state:'conflict'};
  const {asset_id,...result}=w;
  const dateLocal=ts=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ts));
  const recentEmail=email.state==='pending_validation'&&email.reportDate&&Math.abs(time(email.reportDate,true)-time(dateLocal(w.lastReportedAt),true))<=3*day;
  const emailStatus=explicitStatus(email.reportedStatus);
  const differences=[];
  if(recentEmail&&w.status&&emailStatus&&w.status!==emailStatus)differences.push('Estado distinto al correo');
  if(recentEmail&&w.value!==null&&email.value!==null&&w.unit===email.unit&&w.value!==email.value)differences.push('Lectura distinta al correo');
  if(meter.state==='recorded'&&w.value!==null&&w.unit===meter.unit&&meter.at&&dateLocal(meter.at)===dateLocal(w.lastReportedAt)&&meter.value!==w.value)differences.push('Lectura distinta al registro de la misma fecha');
  return {...result,differences};
}
async function loadFleetWhatsapp(supabase,organizationId,assets,now,policy){
  if(!policy)return null;
  try{
    const all=completeRows(await supabase.from('motil_whatsapp_groups').select('id,enabled,display_name,chat_id',{count:'exact'}).eq('organization_id',organizationId).eq('enabled',true).limit(51));
    if(!all||all.length>50)return null;
    const groups=all.filter(policy),ids=groups.map(g=>g.id);
    if(!ids.length)return [];
    const messageResult=await supabase.from('motil_whatsapp_messages').select('id,group_id,body,occurred_at',{count:'exact'}).eq('organization_id',organizationId).in('group_id',ids).gte('occurred_at',new Date(now-7*day).toISOString()).lte('occurred_at',new Date(now).toISOString()).order('occurred_at',{ascending:false}).limit(240);
    const messages=completeRows(messageResult);
    if(!messages||messages.length>240||messages.some(m=>!ids.includes(m.group_id)))return null;
    const fresh=completeRows(await supabase.from('motil_whatsapp_groups').select('id,enabled,display_name,chat_id',{count:'exact'}).eq('organization_id',organizationId).in('id',ids).limit(51));
    if(!fresh||fresh.length!==ids.length||ids.some(id=>!fresh.some(g=>g.id===id&&policy(g))))return null;
    return projectFleetWhatsapp(assets,messages,now);
  }catch{return null;}
}
// Forecasts are advisory only. They use report dates (Chile calendar), no
// delivery timestamps, no inferred daily usage and no canonical changes.
export const FLEET_ESTIMATE_POLICY=Object.freeze({historyDays:30,minimumDistinctDays:3,minimumSpanDays:5,maxReadingAgeDays:3,maxRateRatio:3,maxHorizonDays:90,upcomingDays:7});
const reportProvenance=r=>r.review_status==='needs_review'&&r.official_meter_written===false&&r.evidence_status==='email_workbook_no_meter_photo'&&typeof r.source_manifest_id==='string'&&r.source_manifest_id&&typeof r.source_file_sha256==='string'&&/^[a-f0-9]{64}$/i.test(r.source_file_sha256)&&typeof r.source_sheet==='string'&&r.source_sheet&&Number.isInteger(r.source_row)&&r.source_row>0;
const uniqueCandidate=r=>/^IDENTITY_CANDIDATE: (?:patente exacta única en (?:nombre de activo|CC reportado)|misma faena y nombre estable en registro previo|CC exacto documentado y activo vigente); revisión pendiente(?:\s*\||$)/i.test(r.review_reason||'');
const chileDay=ms=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
export function estimateReportedMaintenance(rows,email,whatsapp,official,now){
  const p=FLEET_ESTIMATE_POLICY;
  const no=(reason,state='unavailable',sampleDays=null,spanDays=null)=>({state,reason,date:null,daysUntil:null,ratePerDay:null,sampleDays,spanDays});
  if(rows===null||email.state==='unavailable')return no('source_unavailable');
  if(email.state==='conflict')return no('same_day_conflict','review');
  if(email.state!=='pending_validation')return no('no_report');
  if(whatsapp?.state==='conflict'||(whatsapp?.differences?.length??0)>0)return no('cross_source_conflict','review');
  if(official?.state==='recorded'&&official.at&&email.reportDate&&chileDay(time(official.at))===email.reportDate&&email.value!==null&&(official.unit!==email.unit||official.value!==email.value))return no('cross_source_conflict','review');
  if(email.remaining!==null&&email.remaining<=0)return no('reported_overdue','reported_overdue');
  if(email.remaining===null||email.remaining<=0||email.value===null||!email.unit||email.interval===null||email.interval<=0||email.lastMaintenance===null||email.nextMaintenance!==email.lastMaintenance+email.interval)return no('plan_unverified');
  const today=time(chileDay(now),true),last=time(email.reportDate,true);
  if(last===null||last>today||today-last>p.maxReadingAgeDays*day)return no('stale_reading');
  const sample=new Map();
  for(const r of rows){
    if(!reportProvenance(r))continue;
    const date=time(r.report_date,true);
    if(date===null||typeof r.report_date!=='string'||r.report_date.length!==10)return no('date_unverified','review');
    if(date<today-p.historyDays*day)continue;
    if(date>today||/DATE_REVIEW/i.test(r.review_reason||''))return no('date_unverified','review');
    if(!uniqueCandidate(r))return no('identity_unverified','review');
    if(/METER_BLOCKED|hor[oó]metro\s+malo/i.test(r.review_reason||''))return no('meter_blocked','review');
    const unit=explicitUnit(r.meter_unit),value=finite(r.meter_value);
    if(unit!==email.unit||value===null||value<0)return no('meter_unit_or_value_conflict','review');
    if(sample.has(date)&&sample.get(date)!==value)return no('same_day_conflict','review');
    sample.set(date,value);
  }
  const readings=[...sample].sort((a,b)=>a[0]-b[0]);
  const n=readings.length,span=n?(readings[n-1][0]-readings[0][0])/day:0;
  if(n<p.minimumDistinctDays||span<p.minimumSpanDays)return no('insufficient_history','unavailable',n,span);
  const latest=readings[n-1];
  if(latest[0]!==last||latest[1]!==email.value)return no('latest_evidence_mismatch','review',n,span);
  const rates=[];
  for(let i=1;i<n;i++){
    const delta=readings[i][1]-readings[i-1][1];
    if(delta<0)return no('regressive_meter','review',n,span);
    if(delta===0)return no('zero_or_unstable_rate','unavailable',n,span);
    rates.push(delta/((readings[i][0]-readings[i-1][0])/day));
  }
  const lo=Math.min(...rates),hi=Math.max(...rates),rate=(latest[1]-readings[0][1])/span;
  if(!Number.isFinite(rate)||rate<=0||!Number.isFinite(hi/lo)||hi/lo>p.maxRateRatio)return no('zero_or_unstable_rate','unavailable',n,span);
  const horizon=Math.ceil(email.remaining/rate);
  if(!Number.isFinite(horizon)||horizon<=0||horizon>p.maxHorizonDays)return no('outside_horizon','unavailable',n,span);
  const target=last+horizon*day,daysUntil=(target-today)/day;
  return {state:daysUntil<=0?'estimate_due':daysUntil<=p.upcomingDays?'estimate_upcoming':'estimated',reason:null,date:new Date(target).toISOString().slice(0,10),daysUntil,ratePerDay:rate,sampleDays:n,spanDays:span};
}
const shortText=(value,max=160)=>typeof value==='string'&&value.trim()?value.trim().slice(0,max):null;
function reviewReferences(rows){
  const seen=new Set(),refs=[];
  const dated=rows.filter(reportProvenance).sort((a,b)=>String(b.report_date).localeCompare(String(a.report_date)));
  for(const r of dated){
    if(typeof r.report_date!=='string'||r.report_date.length!==10||time(r.report_date,true)===null)continue;
    const key=JSON.stringify([r.source_manifest_id,r.source_sheet,r.source_row]);
    if(seen.has(key))continue;
    seen.add(key);
    refs.push({date:r.report_date,sheet:shortText(r.source_sheet,100),row:r.source_row,manifestId:shortText(r.source_manifest_id,80),fileSha256:r.source_file_sha256});
    if(refs.length===3)break;
  }
  return refs;
}
const reviewGroup=value=>String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('es-CL');
function classifyIdentity(rows){
  if(rows.some(r=>/patente.*CC.*(?:discrep|ambigu)|patente declarada y CC/i.test(r.review_reason||'')))return {reason:'plate_cc_conflict',required:'Confirmar patente y centro de costo en el mismo respaldo del vehículo.'};
  if(rows.some(r=>/no comparable|modelo.*discrep/i.test(r.review_reason||'')))return {reason:'different_equipment',required:'Confirmar modelo, número de serie, faena y lectura del mismo equipo.'};
  if(rows.some(r=>/\bx\s*[0-9]+\b/i.test(r.asset_name_raw||'')))return {reason:'grouped_equipment',required:'Listado individual con código/serie y faena, no asignar un conjunto a un único activo.'};
  return {reason:'identity_unconfirmed',required:'Código o número de serie y faena verificados contra el maestro vigente.'};
}
const reviewPolicy={
  same_day_conflict:['source','Comparar originales de la misma fecha; confirmar lectura, unidad y equipo correctos.'],
  cross_source_conflict:['source','Conciliar reporte, registro fechado y WhatsApp con evidencia original; no elegir fuente sin respaldo.'],
  date_unverified:['source','Confirmar fecha efectiva de lectura en el reporte original.'],
  latest_evidence_mismatch:['source','Confirmar que la lectura actual coincide con el reporte fechado.'],
  identity_unverified:['identity','Confirmar código o número de serie y faena, sin asignar por aproximación.'],
  meter_blocked:['meter','Foto o lectura respaldada de medidor funcional, con fecha y unidad.'],
  meter_unit_or_value_conflict:['meter','Confirmar unidad y valores del mismo medidor por fecha.'],
  regressive_meter:['meter','Acreditar cambio o reinicio de medidor y lectura posterior válida.'],
  plan_unverified:['plan','Última mantención respaldada e intervalo/objetivo aprobados para la unidad correcta.'],
  reported_overdue:['plan','Verificar lectura actual, intervención y respaldo de OT; plan reportado no oficial.'],
  insufficient_history:['history','Al menos 3 fechas distintas, 5 días de historial y lecturas crecientes respaldadas.'],
  zero_or_unstable_rate:['history','Nuevas lecturas respaldadas que permitan comprobar una tasa positiva y estable.'],
  stale_reading:['history','Lectura respaldada de los últimos 3 días.'],
  outside_horizon:['history','Actualizar historial; no proyectar más allá de 90 días.'],
};
export function buildFleetReviewQueue(unlinked,linked,entries,now){
  if(unlinked===undefined)return {state:'scope_limited',unlinkedRowCount:null,items:[]};
  const today=time(chileDay(now),true),cutoff=today-30*day;
  const inWindow=r=>typeof r.report_date==='string'&&r.report_date.length===10&&time(r.report_date,true)!==null&&time(r.report_date,true)>=cutoff&&time(r.report_date,true)<=today;
  const unlinkedGroups=new Map(),items=[];
  const validUnlinked=unlinked===null?null:unlinked.filter(r=>r.candidate_asset_id===null&&inWindow(r)&&r.review_status==='needs_review'&&r.official_meter_written===false&&r.evidence_status==='email_workbook_no_meter_photo');
  for(const r of validUnlinked||[]){
    const key=JSON.stringify([reviewGroup(r.mine_name),reviewGroup(r.asset_name_raw)||r.id]);
    const group=unlinkedGroups.get(key)||[];group.push(r);unlinkedGroups.set(key,group);
  }
  for(const [key,rows] of unlinkedGroups){
    const recent=[...rows].sort((a,b)=>b.report_date.localeCompare(a.report_date))[0],decision=classifyIdentity(rows);
    items.push({key:'unlinked:'+key,kind:'identity',linked:false,name:shortText(recent.asset_name_raw)||'Equipo sin identificación',mine:shortText(recent.mine_name)||'Faena no indicada',code:null,date:recent.report_date,rowCount:rows.length,...decision,sources:reviewReferences(rows),whatsappMessageId:null,allReportsOverdue:false});
  }
  if(linked!==null)for(const entry of entries){
    if(entry.reportedEmail.state==='not_reported'||entry.reportedEmail.state==='unavailable')continue;
    const reason=entry.maintenanceEstimate.reason;
    const policy=reviewPolicy[reason];
    if(!policy)continue;
    const rows=(linked.get(entry.id)||[]).filter(inWindow);
    if(!rows.length)continue;
    const sorted=[...rows].sort((a,b)=>String(b.report_date).localeCompare(String(a.report_date)));
    let references=sorted;
    if(reason==='same_day_conflict'){
      const byDay=new Map();
      for(const r of rows){const v=byDay.get(r.report_date)||[];v.push(r);byDay.set(r.report_date,v);}
      const conflicts=[...byDay.values()].filter(group=>new Set(group.map(r=>JSON.stringify([explicitUnit(r.meter_unit),finite(r.meter_value),r.reported_equipment_status||null]))).size>1).flat();
      if(conflicts.length)references=conflicts;
      else if(entry.reportedEmail.reportDate)references=sorted.filter(r=>r.report_date===entry.reportedEmail.reportDate);
    }
    const annual=reason==='plan_unverified'&&sorted.some(r=>r.report_date===sorted[0].report_date&&reviewGroup(r.meter_unit)==='anual');
    const required=annual?'Acta u OT con fecha de última mantención anual y próxima fecha aprobada.':policy[1];
    items.push({key:'linked:'+entry.id,kind:policy[0],linked:true,name:entry.name||entry.code||'Activo sin nombre',mine:shortText(sorted[0].mine_name)||'Faena no indicada',code:entry.code,date:entry.reportedEmail.reportDate||sorted[0].report_date,rowCount:rows.length,reason:annual?'annual_without_date':reason,required,sources:reviewReferences(references),whatsappMessageId:entry.whatsapp.messageId||null,allReportsOverdue:entry.reportedEmail.allReportsOverdue===true});
  }
  const order={identity:0,source:1,meter:2,plan:3,history:4};
  items.sort((a,b)=>order[a.kind]-order[b.kind]||String(b.date||'').localeCompare(String(a.date||''))||a.name.localeCompare(b.name,'es'));
  return {state:unlinked===null||linked===null?'partial':'complete',unlinkedRowCount:validUnlinked===null?null:validUnlinked.length,items};
}
async function loadUnlinkedReviewRows(supabase,organizationId,now,include){
  if(!include)return undefined;
  try{
    const today=chileDay(now),cutoff=new Date(time(today,true)-30*day).toISOString().slice(0,10);
    const rows=completeRows(await supabase.from('motil_email_equipment_meter_stage')
      .select('id,candidate_asset_id,asset_name_raw,mine_name,source_manifest_id,source_file_sha256,source_sheet,source_row,report_date,review_reason,review_status,evidence_status,official_meter_written,meter_unit,meter_value,next_maintenance_meter,last_maintenance_meter,maintenance_interval,previous_meter_value,previous_meter_date,reported_equipment_status,reported_issue',{count:'exact'})
      .eq('organization_id',organizationId).is('candidate_asset_id',null).eq('review_status','needs_review').eq('official_meter_written',false).eq('evidence_status','email_workbook_no_meter_photo')
      .gte('report_date',cutoff).lte('report_date',today).order('report_date',{ascending:false}).limit(SOURCE_LIMIT));
    if(rows===null||rows.some(r=>r.candidate_asset_id!==null))return null;
    return rows;
  }catch{return null;}
}
export function buildFleetDashboard(assets,sources,now) {
  const av=rowsByAsset(sources.availability,'canonical_asset_id');
  const pr=rowsByAsset(sources.preventive,'canonical_asset_id');
  const cal=rowsByAsset(sources.calendar,'canonical_asset_id');
  const wo=rowsByAsset(sources.orders,'canonical_asset_id');
  const dc=rowsByAsset(sources.documents,'asset_id');
  const mt=rowsByAsset(sources.runtime,'canonical_asset_id');
  const mp=rowsByAsset(sources.planningMeter,'canonical_asset_id');
  const er=rowsByAsset(sources.reportedEmail??null,'candidate_asset_id');
  const wa=rowsByAsset(sources.whatsapp??null,'asset_id');
  const makeEntry=asset=>{
    const official=meter(mp,mt,asset.id,now), email=reportedEmail(er,asset.id,now);
    const whatsapp=whatsappForVehicle(wa,asset.id,email,official);
    const maintenanceEstimate=estimateReportedMaintenance(er===null?null:(er.get(asset.id)||[]),email,whatsapp,official,now);
    return ({
    id:asset.id, code:asset.asset_code, name:asset.name, model:asset.model, type:asset.asset_type,
    manufacturer:asset.manufacturer, plate:asset.license_plate, costCenter:asset.cost_center_code,
    recordedStatus:asset.operational_status||null,
    availability:availability(av,asset.id), preventive:preventive(pr,asset.id), calendar:calendarPreventive(cal,asset.id,now),
    openOrders:wo===null?null:new Set((wo.get(asset.id)||[]).filter(isOpenOrder).map(row=>row.id)).size,
    documents:documented(dc,asset.id,now), meter:official, reportedEmail:email, whatsapp, maintenanceEstimate,
  });};
  const vehicles=assets.filter(isFleetVehicle).map(makeEntry);
  // Reported equipment is not the vehicle fleet; only show canonical assets
  // with explicit candidate-linked staging rows, never duplicate the master.
  const reportedEquipment=er===null?[]:assets.filter(asset=>!isFleetVehicle(asset)&&er.has(asset.id)).map(makeEntry).filter(entry=>entry.reportedEmail.state!=='not_reported');
  const reviewQueue=buildFleetReviewQueue(sources.unlinkedEmail,er,[...vehicles,...reportedEquipment],now);
  const correctionLineage=buildWorkshopLineage(sources.reportedEmail??null,sources.unlinkedEmail,sources.correctionManifests,now);
  const documentaryQA=buildDocumentaryQA(sources.reportedEmail??null,sources.unlinkedEmail,sources.documentaryManifests,now);
  return {vehicles,reportedEquipment,reviewQueue,correctionLineage,documentaryQA, sourceStates:Object.fromEntries(Object.entries(sources).filter(([name])=>!['unlinkedEmail','correctionManifests','documentaryManifests'].includes(name)).map(([name,rows])=>[name,rows===null?'unavailable':'complete'])),
    summary:{total:vehicles.length,
      availabilityObserved:av===null?null:vehicles.filter(v=>v.availability.state==='observed').length,
      preventiveAlerts:pr===null||cal===null?null:vehicles.filter(v=>v.preventive.overdue>0||v.calendar.overdue>0).length,
      documentAlerts:dc===null?null:vehicles.filter(v=>v.documents.expired>0||v.documents.upcoming>0).length,
      vehiclesWithOrders:wo===null?null:vehicles.filter(v=>v.openOrders>0).length,
      meterRecorded:mp===null?null:vehicles.filter(v=>v.meter.state==='recorded').length}};
}

const specs = {
  availability:['asset_operational_state_v1','canonical_asset_id','canonical_asset_id,availability_evidence_status,availability_pct,last_availability_date,availability_days_30d,scheduled_minutes_30d',[]],
  preventive:['preventive_maintenance_hour_status_v1','canonical_asset_id','canonical_asset_id,hour_status,remaining_hours',[['enabled',true]]],
  calendar:['preventive_maintenance_schedules','canonical_asset_id','canonical_asset_id,frequency_days,next_scheduled_date',[['enabled',true]]],
  orders:['maintenance_work_orders','canonical_asset_id','canonical_asset_id,id,status',[]],
  documents:['module_documents','asset_id','asset_id,status,valid_until',[['module','mantenimiento'],['category','equipos'],['is_active',true]]],
  runtime:['asset_runtime_summary_v1','canonical_asset_id','canonical_asset_id,reading_count,latest_meter_hours,last_reading_at,reset_count',[]],
  reportedEmail:['motil_email_equipment_meter_stage','candidate_asset_id','candidate_asset_id,asset_name_raw,mine_name,source_manifest_id,source_file_sha256,source_sheet,source_row,report_date,meter_unit,meter_value,maintenance_interval,last_maintenance_meter,next_maintenance_meter,previous_meter_value,previous_meter_date,reported_equipment_status,reported_work,reported_issue,review_status,evidence_status,official_meter_written,review_reason',[['review_status','needs_review'],['official_meter_written',false],['evidence_status','email_workbook_no_meter_photo']]],
  planningMeter:['planning_asset_meter_readings','canonical_asset_id','canonical_asset_id,meter_value,meter_unit,recorded_at',[]],
};
/**
 * @param {*} supabase Existing authenticated server-side client.
 * @param {string} organizationId
 * @param {number} now
 * @param {((group: import('../messages/whatsapp-operational-projection.mjs').WhatsappSourceGroup) => boolean) | null} [whatsappPolicy]
 * @param {boolean} [includeReportedEquipment] Existing organization-wide maintenance scope only.
 * @param {{locationMatches:(location:string|null)=>boolean,orderFilter:string,orderMatches:(row:{workshop_site?:string|null,assigned_person_id?:string|null})=>boolean}|null} [workshopAccess] Server-resolved workshop authorization.
 */
export async function loadFleetDashboard(supabase,organizationId,now,whatsappPolicy=null,includeReportedEquipment=false,workshopAccess=null) {
  if(workshopAccess){
    includeReportedEquipment=false;
    whatsappPolicy=null;
  }
  // The inventory is the existing canonical active-asset master; no duplicate list.
  const inventory=completeRows(await supabase.from('canonical_assets_current')
    .select('id,asset_code,name,asset_type,category,manufacturer,model,license_plate,cost_center_code,operational_status,location',{count:'exact'})
    .eq('organization_id',organizationId).eq('is_active',true).order('id').limit(SOURCE_LIMIT));
  if(inventory===null)return null;
  const inventoryIds=inventory.map(asset=>asset.id);
  if(new Set(inventoryIds).size!==inventoryIds.length || inventoryIds.some(id=>typeof id!=='string'||!id))return null;
  // No inference from candidate names, historic orders or missing location.
  const assets=workshopAccess?inventory.filter(asset=>workshopAccess.locationMatches(asset.location??null)):inventory;
  const assetIds=assets.map(asset=>asset.id);
  const ids=assets.filter(isFleetVehicle).map(asset=>asset.id);
  const entries=await Promise.all(Object.entries(specs).map(async ([name,[table,key,columns,filters]])=>{
    const all=[];
    const sourceIds=includeReportedEquipment&&['reportedEmail','planningMeter'].includes(name)?assetIds:ids;
    // Bounded batch requests; no per-vehicle network calls. Any failed or
    // truncated page suppresses this source's figures across the fleet.
    for(let i=0;i<sourceIds.length;i+=ASSET_CHUNK){
      const batch=sourceIds.slice(i,i+ASSET_CHUNK);
      try {
        let query=supabase.from(table).select(workshopAccess&&name==='orders'?columns+',workshop_site,assigned_person_id':columns,{count:'exact'}).eq('organization_id',organizationId).in(key,batch);
        for(const [column,value] of filters)query=query.eq(column,value);
        if(name==='orders'){
          query=query.not('status','in','(completed,closed,cancelled,canceled)');
          if(workshopAccess)query=query.or(workshopAccess.orderFilter);
        }
        const rows=completeRows(await query.limit(SOURCE_LIMIT));
        if(rows===null||rows.some(row=>!batch.includes(row[key])))return [name,null];
        if(name==='orders'&&rows.some(row=>typeof row.id!=='string'||!row.id||typeof row.status!=='string'||!row.status.trim()))return [name,null];
        if(workshopAccess&&name==='orders'&&rows.some(row=>!workshopAccess.orderMatches(row)))return [name,null];
        // Candidate-linked reports from a different or unknown mine cannot
        // contribute evidence to the local dashboard.
        all.push(...(workshopAccess&&name==='reportedEmail'?rows.filter(row=>workshopAccess.locationMatches(row.mine_name??null)):rows));
      }catch{return [name,null];}
    }
    return [name,all];
  }));
  const [whatsapp,unlinkedEmail]=await Promise.all([loadFleetWhatsapp(supabase,organizationId,assets,now,whatsappPolicy),loadUnlinkedReviewRows(supabase,organizationId,now,includeReportedEquipment)]);
  const sources=Object.fromEntries(entries);
  let correctionManifests=[];
  if(includeReportedEquipment){
    const candidates=workshopLineageGroups([...(sources.reportedEmail||[]),...(unlinkedEmail||[])],now);
    const manifests=[...new Set(candidates.groups.flatMap(g=>g.rows.map(r=>r.source_manifest_id)))];
    // Same organization and exact source references already admitted by the
    // existing organization-wide review scope; never query a workshop head.
    for(let i=0;i<manifests.length;i+=ASSET_CHUNK){
      const batch=manifests.slice(i,i+ASSET_CHUNK);
      try{
        const rows=completeRows(await supabase.from('motil_email_source_manifest')
          .select('id,gmail_message_id,attachment_index,email_sent_at,source_sha256,download_state,sender_verified:source_profile->sender_verified,original_hash_verified:source_profile->original_gmail_attachment_hash_verified,gmail_thread_id:source_profile->>gmail_thread_id,message_evidence_sha256:source_profile->>message_evidence_sha256,correction_receipts:source_profile->workshop_correction_evidence_v1',{count:'exact'})
          .eq('organization_id',organizationId).in('id',batch).limit(SOURCE_LIMIT));
        if(rows===null||rows.some(r=>!batch.includes(r.id))){correctionManifests=null;break;}
        correctionManifests.push(...rows.map(r=>({id:r.id,gmail_message_id:r.gmail_message_id,attachment_index:r.attachment_index,email_sent_at:r.email_sent_at,source_sha256:r.source_sha256,download_state:r.download_state,
          source_profile:{sender_verified:r.sender_verified,original_gmail_attachment_hash_verified:r.original_hash_verified,gmail_thread_id:r.gmail_thread_id,message_evidence_sha256:r.message_evidence_sha256,workshop_correction_evidence_v1:r.correction_receipts}})));
      }catch{correctionManifests=null;break;}
    }
  }
  // Only organization-wide reviewers may see the documentary QA rollup or
  // source mail links. This minimal read is isolated from existing lineage.
  let documentaryManifests=includeReportedEquipment?[]:undefined;
  if(includeReportedEquipment){
    const ids=documentaryManifestIds(sources.reportedEmail,unlinkedEmail,now);
    for(let i=0;i<ids.length;i+=ASSET_CHUNK){
      const batch=ids.slice(i,i+ASSET_CHUNK);
      try{
        const rows=completeRows(await supabase.from('motil_email_source_manifest')
          .select('id,source_sha256,source_size_bytes,source_cutoff_date,filename,domain,download_state,ingest_state,gmail_message_id,attachment_index,sender_verified:source_profile->sender_verified,original_hash_verified:source_profile->original_gmail_attachment_hash_verified',{count:'exact'})
          .eq('organization_id',organizationId).in('id',batch).limit(SOURCE_LIMIT));
        if(rows===null||rows.some(row=>!batch.includes(row.id))){documentaryManifests=null;break;}
        documentaryManifests.push(...rows);
      }catch{documentaryManifests=null;break;}
    }
  }
  return buildFleetDashboard(assets,{...sources,whatsapp,unlinkedEmail,correctionManifests,documentaryManifests},now);
}

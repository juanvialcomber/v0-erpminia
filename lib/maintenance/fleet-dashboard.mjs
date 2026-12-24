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
  const empty=state=>({state,reportDate:null,unit:null,value:null,interval:null,lastMaintenance:null,nextMaintenance:null,reportedStatus:null,reportedWork:null,reportedIssue:null,sourceRow:null,sourceSheet:null,cacheVariance:false,remaining:null});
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
  if(dated.filter(r=>r.report_date===latest.report_date).some(r=>JSON.stringify(asReport(r))!==JSON.stringify(report)))return {...empty('conflict'),reportDate:latest.report_date};
  return {state:'pending_validation',...report,sourceRow:latest.source_row,sourceSheet:latest.source_sheet.slice(0,100)};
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
  const vehicles=assets.filter(isFleetVehicle).map(asset=>({
    id:asset.id, code:asset.asset_code, name:asset.name, model:asset.model, type:asset.asset_type,
    manufacturer:asset.manufacturer, plate:asset.license_plate, costCenter:asset.cost_center_code,
    recordedStatus:asset.operational_status||null,
    availability:availability(av,asset.id), preventive:preventive(pr,asset.id), calendar:calendarPreventive(cal,asset.id,now),
    openOrders:wo===null?null:new Set((wo.get(asset.id)||[]).filter(isOpenOrder).map(row=>row.id)).size,
    documents:documented(dc,asset.id,now), meter:meter(mp,mt,asset.id,now), reportedEmail:reportedEmail(er,asset.id,now),
  }));
  return {vehicles, sourceStates:Object.fromEntries(Object.entries(sources).map(([name,rows])=>[name,rows===null?'unavailable':'complete'])),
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
  reportedEmail:['motil_email_equipment_meter_stage','candidate_asset_id','candidate_asset_id,source_manifest_id,source_file_sha256,source_sheet,source_row,report_date,meter_unit,meter_value,maintenance_interval,last_maintenance_meter,next_maintenance_meter,reported_equipment_status,reported_work,reported_issue,review_status,evidence_status,official_meter_written,review_reason',[['review_status','needs_review'],['official_meter_written',false],['evidence_status','email_workbook_no_meter_photo']]],
  planningMeter:['planning_asset_meter_readings','canonical_asset_id','canonical_asset_id,meter_value,meter_unit,recorded_at',[]],
};
export async function loadFleetDashboard(supabase,organizationId,now) {
  // The inventory is the existing canonical active-asset master; no duplicate list.
  const assets=completeRows(await supabase.from('canonical_assets_current')
    .select('id,asset_code,name,asset_type,category,manufacturer,model,license_plate,cost_center_code,operational_status',{count:'exact'})
    .eq('organization_id',organizationId).eq('is_active',true).order('id').limit(SOURCE_LIMIT));
  if(assets===null)return null;
  const ids=assets.filter(isFleetVehicle).map(asset=>asset.id);
  if(new Set(ids).size!==ids.length || ids.some(id=>typeof id!=='string'||!id))return null;
  const entries=await Promise.all(Object.entries(specs).map(async ([name,[table,key,columns,filters]])=>{
    const all=[];
    // Bounded batch requests; no per-vehicle network calls. Any failed or
    // truncated page suppresses this source's figures across the fleet.
    for(let i=0;i<ids.length;i+=ASSET_CHUNK){
      const batch=ids.slice(i,i+ASSET_CHUNK);
      try {
        let query=supabase.from(table).select(columns,{count:'exact'}).eq('organization_id',organizationId).in(key,batch);
        for(const [column,value] of filters)query=query.eq(column,value);
        if(name==='orders')query=query.not('status','in','(completed,closed,cancelled,canceled)');
        const rows=completeRows(await query.limit(SOURCE_LIMIT));
        if(rows===null||rows.some(row=>!batch.includes(row[key])))return [name,null];
        if(name==='orders'&&rows.some(row=>typeof row.id!=='string'||!row.id||typeof row.status!=='string'||!row.status.trim()))return [name,null];
        all.push(...rows);
      }catch{return [name,null];}
    }
    return [name,all];
  }));
  return buildFleetDashboard(assets,Object.fromEntries(entries),now);
}

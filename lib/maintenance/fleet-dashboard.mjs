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
function meter(grouped,id,now) {
  const row=one(grouped,id), hours=finite(row?.latest_meter_hours), count=finite(row?.reading_count), date=time(row?.last_reading_at);
  if(grouped===null)return {state:'unavailable',hours:null,at:null};
  if(hours===null||hours<0||count===null||count<1||!Number.isInteger(count)||finite(row?.reset_count)!==0||date===null||date>now)
    return {state:'unknown',hours:null,at:null};
  return {state:'recorded',hours,at:row.last_reading_at};
}
export function buildFleetDashboard(assets,sources,now) {
  const av=rowsByAsset(sources.availability,'canonical_asset_id');
  const pr=rowsByAsset(sources.preventive,'canonical_asset_id');
  const wo=rowsByAsset(sources.orders,'canonical_asset_id');
  const dc=rowsByAsset(sources.documents,'asset_id');
  const mt=rowsByAsset(sources.runtime,'canonical_asset_id');
  const vehicles=assets.filter(isFleetVehicle).map(asset=>({
    id:asset.id, code:asset.asset_code, name:asset.name, model:asset.model, type:asset.asset_type,
    manufacturer:asset.manufacturer, plate:asset.license_plate, costCenter:asset.cost_center_code,
    recordedStatus:asset.operational_status||null,
    availability:availability(av,asset.id), preventive:preventive(pr,asset.id),
    openOrders:wo===null?null:new Set((wo.get(asset.id)||[]).map(row=>row.work_order_id)).size,
    documents:documented(dc,asset.id,now), meter:meter(mt,asset.id,now),
  }));
  return {vehicles, sourceStates:Object.fromEntries(Object.entries(sources).map(([name,rows])=>[name,rows===null?'unavailable':'complete'])),
    summary:{total:vehicles.length,
      availabilityObserved:av===null?null:vehicles.filter(v=>v.availability.state==='observed').length,
      preventiveAlerts:pr===null?null:vehicles.filter(v=>v.preventive.overdue>0).length,
      documentAlerts:dc===null?null:vehicles.filter(v=>v.documents.expired>0||v.documents.upcoming>0).length,
      vehiclesWithOrders:wo===null?null:vehicles.filter(v=>v.openOrders>0).length,
      meterRecorded:mt===null?null:vehicles.filter(v=>v.meter.state==='recorded').length}};
}

const specs = {
  availability:['asset_operational_state_v1','canonical_asset_id','canonical_asset_id,availability_evidence_status,availability_pct,last_availability_date,availability_days_30d,scheduled_minutes_30d',[]],
  preventive:['preventive_maintenance_hour_status_v1','canonical_asset_id','canonical_asset_id,hour_status,remaining_hours',[['enabled',true]]],
  orders:['work_order_close_readiness_v2','canonical_asset_id','canonical_asset_id,work_order_id',[]],
  documents:['module_documents','asset_id','asset_id,status,valid_until',[['module','mantenimiento'],['category','equipos'],['is_active',true]]],
  runtime:['asset_runtime_summary_v1','canonical_asset_id','canonical_asset_id,reading_count,latest_meter_hours,last_reading_at,reset_count',[]],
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
        const rows=completeRows(await query.limit(SOURCE_LIMIT));
        if(rows===null||rows.some(row=>!batch.includes(row[key])))return [name,null];
        all.push(...rows);
      }catch{return [name,null];}
    }
    return [name,all];
  }));
  return buildFleetDashboard(assets,Object.fromEntries(entries),now);
}

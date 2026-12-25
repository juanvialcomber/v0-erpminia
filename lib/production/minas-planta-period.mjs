import {isCalendarDate} from './stock-reconciliation.mjs';
import {hasExplicitDashboardTestTag} from '../dashboard/module-dashboard-counts.mjs';

export const MINAS_PLANTA_PATH='/dashboard/produccion/minas-planta';
export const MINAS_PLANTA_API='/api/produccion/minas-planta';
export const EXTRACTION_METRICS=Object.freeze(['extraction_actual_peumo','extraction_actual_don_jaime']);
const DAY=86_400_000;
const dryBases=new Set(['tms','t secas','toneladas secas','toneladas metricas secas']);
const round=v=>Math.round(v*1000)/1000;
const normalize=v=>String(v??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
function tons(value){
  if(typeof value!=='number'&&(typeof value!=='string'||!/^\d+(\.\d+)?$/.test(value)))return null;
  const n=Number(value);
  return Number.isFinite(n)&&n>=0&&n<=1e9?n:null;
}
// Convert already-validated quantities to exact decimal terms. Keep original
// database decimal strings; use the canonical decimal for numeric inputs.
function decimalTerm(raw,validated){
  const text=typeof raw==='string'&&raw.length<=512?raw:String(validated);
  const [,whole,fraction='',exponent='0']=/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
  return {coefficient:BigInt(whole+fraction),scale:fraction.length-Number(exponent)};
}

function roundedTmsDelta(extraction,treatment){
  const scale=Math.max(3,...extraction.map(t=>t.scale),...treatment.map(t=>t.scale));
  const sum=terms=>terms.reduce((total,t)=>total+t.coefficient*10n**BigInt(scale-t.scale),0n);
  const delta=sum(treatment)-sum(extraction);
  const divisor=10n**BigInt(scale-3);
  const magnitude=delta<0n?-delta:delta;
  const milli=(magnitude+divisor/2n)/divisor;
  return milli===0n?0:(delta<0n?-1:1)*Number(milli)/1000;
}

const safeMonth=month=>typeof month==='string'&&/^20\d\d-(0[1-9]|1[0-2])$/.test(month);
export function minasPlantaBounds(month,today){
  if(!safeMonth(month)||!isCalendarDate(today))return null;
  const start=month+'-01';
  if(start>today)return null;
  const dt=new Date(start+'T12:00:00Z');
  dt.setUTCMonth(dt.getUTCMonth()+1);dt.setUTCDate(0);
  const end=dt.toISOString().slice(0,10);
  return {start,end:end>today?today:end};
}

export function buildMinasPlantaPeriod({month,start,through,extractionDoc,extractionState,records,plantRows,plantAvailable,generatedAt}){
  if(!safeMonth(month)||!isCalendarDate(start)||!isCalendarDate(through)||start!==month+'-01'||through.slice(0,7)!==month||through<start)return null;
  const extractionWindow=extractionState==='available'&&extractionDoc?.period_start===start&&extractionDoc?.period_end===through;
  const extractionTerms=[];
  const byMine=EXTRACTION_METRICS.map((type,index)=>{
    const subset=extractionWindow?records.filter(row=>row.record_type===type):[];
    const row=subset.length===1?subset[0]:null;
    const data=row?.normalized_values;
    const value=data?.role==='actual'&&data.cutoff===through&&data.unit==='t'?tons(data.value):null;
    if(value!==null)extractionTerms.push(decimalTerm(data.value,value));
    return {mine:index===0?'Peumo':'Don Jaime',value,unit:value===null?null:dryBases.has(normalize(data.reported_unit))?'TMS':'t',
      sourceRow:value===null?null:row.source_row,sheet:value===null?null:row.source_sheet};
  });
  const extractionComplete=byMine.every(item=>item.value!==null)&&extractionWindow&&byMine[0].unit===byMine[1].unit;
  const extractionDry=extractionComplete&&byMine.every(item=>item.unit==='TMS');
  const extracted=extractionComplete?round(byMine.reduce((sum,row)=>sum+row.value,0)):null;
  const throughMs=Date.parse(through+'T12:00:00Z'), startMs=Date.parse(start+'T12:00:00Z');
  const expected=(throughMs-startMs)/DAY+1;
  const rowsByDay=new Map();
  const seen=new Set();
  let rejected=0,unknown=false;
  for(const row of plantRows){
    if(!isCalendarDate(row.operation_date)||row.operation_date<start||row.operation_date>through||!row.plant_shift_id){
      unknown=true;continue;
    }
    if(hasExplicitDashboardTestTag(row.source_file)){rejected++;continue;}
    if(seen.has(row.plant_shift_id))unknown=true;
    seen.add(row.plant_shift_id);
    const list=rowsByDay.get(row.operation_date)??[];
    list.push(row);
    rowsByDay.set(row.operation_date,list);
  }
  let treatedSubtotal=0,coveredDays=0;
  const treatmentTerms=[];
  const gaps=[],gapDetails=[];
  const shiftState=rows=>rows.length===0?'missing':rows.length>1?'duplicate':tons(rows[0].mineral_dry_metric_tons)===null?'invalid_dry_tons':'verified';
  for(let i=0;i<expected;i++){
    const day=new Date(startMs+i*DAY).toISOString().slice(0,10);
    const shifts=rowsByDay.get(day)??[];
    const a=shifts.filter(row=>normalize(row.shift_code)==='a');
    const b=shifts.filter(row=>normalize(row.shift_code)==='b');
    const dryA=a.length===1?tons(a[0].mineral_dry_metric_tons):null;
    const dryB=b.length===1?tons(b[0].mineral_dry_metric_tons):null;
    if(plantAvailable&&shifts.length===2&&dryA!==null&&dryB!==null){
      coveredDays++;treatedSubtotal+=dryA+dryB;
      treatmentTerms.push(decimalTerm(a[0].mineral_dry_metric_tons,dryA),decimalTerm(b[0].mineral_dry_metric_tons,dryB));
    }else{
      gaps.push(day);
      gapDetails.push({day,a:shiftState(a),b:shiftState(b),unexpected:shifts.length-a.length-b.length});
    }
  }
  const plantComplete=plantAvailable&&!unknown&&coveredDays===expected;
  const treated=plantComplete?round(treatedSubtotal):null;
  const canCompare=extractionDry&&plantComplete;
  const reason=!extractionComplete?'extraction_unverified':!extractionDry?'unit_unverified':!plantComplete?'plant_incomplete':null;
  return {month,start,through,generatedAt,
    extraction:{state:extractionComplete?'reported':extractionState==='available'?'incomplete':extractionState,
      value:extracted,unit:extracted===null?null:extractionDry?'TMS':'t',source:extractionWindow?extractionDoc.source_file:null,mines:byMine},
    plant:{state:!plantAvailable||unknown?'unavailable':plantComplete?'complete':'partial',value:treated,
      observedSubtotal:plantAvailable&&!unknown&&coveredDays>0?round(treatedSubtotal):null,
      coveredDays,expectedDays:expected,gaps,gapDetails:plantAvailable&&!unknown?gapDetails:[],excludedTrials:rejected,unit:'TMS'},
    difference:canCompare?roundedTmsDelta(extractionTerms,treatmentTerms):null,reason,
  };
}

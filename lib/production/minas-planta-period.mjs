import {isCalendarDate} from './stock-reconciliation.mjs';
import {compareReportedExtraction} from './engineering-plan-period.mjs';
import {hasExplicitDashboardTestTag} from '../dashboard/module-dashboard-counts.mjs';

export const MINAS_PLANTA_PATH='/dashboard/produccion/minas-planta';
export const MINAS_PLANTA_API='/api/produccion/minas-planta';
export const EXTRACTION_METRICS=Object.freeze(['extraction_actual_peumo','extraction_actual_don_jaime']);
export const EXTRACTION_PLAN_METRICS=Object.freeze(['extraction_plan_peumo','extraction_plan_don_jaime','extraction_month_plan_peumo','extraction_month_plan_don_jaime']);
const DAY=86_400_000;
const dryBases=new Set(['tms','t secas','toneladas secas','toneladas metricas secas']);
const wetBases=new Set(['tmh','t humedas','toneladas humedas','toneladas metricas humedas']);
const round=v=>Math.round(v*1000)/1000;
const normalize=v=>String(v??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
const mineralBasis=unit=>dryBases.has(normalize(unit))?'TMS':wetBases.has(normalize(unit))?'TMH':null;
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

// Keep a signed gap only when the existing canonical comparison admits it.
function productionComparison(actual,expected){
 const a=actual&&{amount:actual.amount,unit:mineralBasis(actual.unit)};
 const e=expected&&{amount:expected.amount,unit:mineralBasis(expected.unit)};
 const result=compareReportedExtraction(a,e,null);
 const status=!actual?'missing_actual':!expected?'missing_reference':!a.unit||!e.unit?'unknown_basis':a.unit!==e.unit?'different_basis':e.amount===0?'zero_reference':'comparable';
 return {status,gap:result.gap===null?null:round(result.gap),compliance:result.compliance===null?null:round(result.compliance)};
}

export function buildMinasPlantaPeriod({month,start,through,extractionDoc,extractionState,records,plantRows,plantAvailable,generatedAt,program=null}){
  if(!safeMonth(month)||!isCalendarDate(start)||!isCalendarDate(through)||start!==month+'-01'||through.slice(0,7)!==month||through<start)return null;
  const extractionWindow=extractionState==='available'&&extractionDoc?.period_start===start&&extractionDoc?.period_end===through;
  const extractionTerms=[];
  const readMetric=(type,role)=>{
    const subset=extractionWindow?records.filter(row=>row.record_type===type):[];
    const row=subset.length===1?subset[0]:null;
    const data=row?.normalized_values;
    const amount=data?.role===role&&data.cutoff===through&&data.unit==='t'?tons(data.value):null;
    return amount===null?null:{amount,unit:typeof data.reported_unit==='string'&&data.reported_unit.trim()?data.reported_unit.trim():null,sourceRow:row.source_row,sheet:row.source_sheet,raw:data.value};
  };
  const actualMetrics=[],expectedMetrics=[];
  const byMine=EXTRACTION_METRICS.map((type,index)=>{
    const actual=readMetric(type,'actual');
    const expected=readMetric(EXTRACTION_PLAN_METRICS[index],'plan');
    const target=readMetric(EXTRACTION_PLAN_METRICS[index+2],'month_plan');
    if(actual)extractionTerms.push(decimalTerm(actual.raw,actual.amount));
    actualMetrics.push(actual);expectedMetrics.push(expected);
    const comparison=productionComparison(actual,expected);
    return {mine:index===0?'Peumo':'Don Jaime',value:actual?.amount??null,unit:actual?(mineralBasis(actual.unit)??'t'):null,
      sourceRow:actual?.sourceRow??null,sheet:actual?.sheet??null,
      expected:expected?{amount:expected.amount,unit:expected.unit,sourceRow:expected.sourceRow,sheet:expected.sheet}:null,
      target:target?{amount:target.amount,unit:target.unit,sourceRow:target.sourceRow,sheet:target.sheet}:null,
      compliance:comparison.compliance,comparison};
  });
  const sumReference=key=>{
    const values=byMine.map(row=>row[key]);
    if(values.some(x=>x===null)||(mineralBasis(values[0].unit)??normalize(values[0].unit))!==(mineralBasis(values[1].unit)??normalize(values[1].unit)))return null;
    return {amount:round(values.reduce((sum,row)=>sum+row.amount,0)),unit:mineralBasis(values[0].unit)??values[0].unit};
  };
  const actualKeys=actualMetrics.map(row=>row?(mineralBasis(row.unit)??normalize(row.unit)):null);
  const extractionComplete=byMine.every(item=>item.value!==null)&&extractionWindow&&actualKeys[0]===actualKeys[1];
  const extractionDry=extractionComplete&&byMine.every(item=>item.unit==='TMS');
  const extracted=extractionComplete?round(byMine.reduce((sum,row)=>sum+row.value,0)):null;
  const totalMetric=metrics=>{
    if(metrics.some(row=>!row))return null;
    const keys=metrics.map(row=>mineralBasis(row.unit)??normalize(row.unit));
    if(keys[0]!==keys[1])return null;
    return {amount:metrics.reduce((sum,row)=>sum+row.amount,0),unit:metrics[0].unit};
  };
  const totalActual=totalMetric(actualMetrics),totalExpected=totalMetric(expectedMetrics);
  const totalComparison=productionComparison(totalActual,totalExpected);
  if(!totalActual&&actualMetrics.every(Boolean))totalComparison.status='mixed_actual_basis';
  else if(!totalExpected&&expectedMetrics.every(Boolean))totalComparison.status='mixed_reference_basis';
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
  // Existing deterministic fine-copper view is the only basis for these
  // metrics. An incomplete period never becomes a weighted month by omission.
  let assayRows=0, assayTms=0, assayFeedCu=0, assayRecoveredCu=0;
  const readAssay=(row,dry)=>{
    const grade=tons(row.head_grade_pct), recovery=tons(row.recovery_pct);
    const feed=tons(row.contained_feed_cu_metric_tons),fine=tons(row.recovered_fine_cu_metric_tons);
    if(row.fine_state!=='deterministic'||grade===null||grade>100||recovery===null||recovery>100||feed===null||fine===null||fine>feed)return;
    // Require consistency with the dry-mass basis and reported recovery;
    // allow a tiny tolerance for database decimal/JS conversion.
    const close=(a,b)=>Math.abs(a-b)<=Math.max(1e-7,Math.abs(a)*1e-9);
    if(!close(feed,dry*grade/100)||!close(fine,feed*recovery/100))return;
    assayRows++;assayTms+=dry;assayFeedCu+=feed;assayRecoveredCu+=fine;
  };
  const treatmentTerms=[];
  const gaps=[],gapDetails=[],daily=[];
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
      daily.push({day,treated:round(dryA+dryB)});
      treatmentTerms.push(decimalTerm(a[0].mineral_dry_metric_tons,dryA),decimalTerm(b[0].mineral_dry_metric_tons,dryB));
      readAssay(a[0],dryA);readAssay(b[0],dryB);
    }else{
      gaps.push(day);daily.push({day,treated:null});
      gapDetails.push({day,a:shiftState(a),b:shiftState(b),unexpected:shifts.length-a.length-b.length});
    }
  }
  const plantComplete=plantAvailable&&!unknown&&coveredDays===expected;
  const treated=plantComplete?round(treatedSubtotal):null;
  const assayComplete=plantComplete&&assayRows===expected*2;
  const metallurgy={
    coveredShifts:plantAvailable&&!unknown?assayRows:null,expectedShifts:expected*2,
    headGradePct:assayComplete&&assayTms>0?round(100*assayFeedCu/assayTms):null,
    recoveryPct:assayComplete&&assayFeedCu>0?round(100*assayRecoveredCu/assayFeedCu):null,
    recoveredFineTons:assayComplete?round(assayRecoveredCu):null,
  };
  const canCompare=extractionDry&&plantComplete;
  const reason=!extractionComplete?'extraction_unverified':!extractionDry?'unit_unverified':!plantComplete?'plant_incomplete':null;
  return {month,start,through,generatedAt,
    extraction:{state:extractionComplete?'reported':extractionState==='available'?'incomplete':extractionState,
      value:extracted,unit:extracted===null?null:byMine[0].unit,comparison:totalComparison,source:extractionWindow?extractionDoc.source_file:null,mines:byMine,expected:sumReference('expected'),target:sumReference('target')},
    plant:{state:!plantAvailable||unknown?'unavailable':plantComplete?'complete':'partial',value:treated,
      observedSubtotal:plantAvailable&&!unknown&&coveredDays>0?round(treatedSubtotal):null,
      coveredDays,expectedDays:expected,daily:plantAvailable&&!unknown?daily:[],sourceRows:plantAvailable&&!unknown?seen.size:null,gaps,gapDetails:plantAvailable&&!unknown?gapDetails:[],excludedTrials:rejected,unit:'TMS'},
    program,metallurgy,difference:canCompare?roundedTmsDelta(extractionTerms,treatmentTerms):null,reason,
  };
}

// Selected evidence stays pinned to the displayed date, even after another
// canonical workbook arrives for this month. No future or foreign month cuts.
export function minasPlantaPinnedCut(month,today,cut){
 const window=minasPlantaBounds(month,today);
 return window&&isCalendarDate(cut)&&cut>=window.start&&cut<=window.end?cut:null;
}

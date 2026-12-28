import {minasPlantaPinnedCut} from './minas-planta-period.mjs';

const DAY=86_400_000;
const calendarDays=(from,to)=>(Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/DAY;
const round=n=>Math.round(n*1000)/1000;
const amount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const knownBasis=u=>u==='TMS'||u==='TMH';
export const MIN_SCENARIO_DAYS=7;

// Descriptive continuation of a verified cumulative cut, not a production
// commitment, statistical forecast, or replacement for subsequent actuals.
export function monthEndScenario(report,today){
  if(!report||!minasPlantaPinnedCut(report.month,today,report.through))return null;
  const [year,month]=report.month.split('-').map(Number);
  const end=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  const start=report.month+'-01';
  if(!end||report.start!==start)return null;
  const elapsedDays=calendarDays(start,report.through)+1;
  const totalDays=calendarDays(start,end)+1;
  const daysAfterCut=calendarDays(report.through,today);
  const remainingDays=totalDays-elapsedDays;
  const state=remainingDays===0?'closed':today>end?'past_cut':'open';
  const row=(label,value,unit,verified,method)=>{
    const base={label,unit:knownBasis(unit)?unit:null,method,rate:null,estimate:null};
    if(!verified||!amount(value))return {...base,status:'missing'};
    if(!knownBasis(unit))return {...base,status:'unknown_basis'};
    if(state==='closed')return {...base,status:'closed',rate:round(value/elapsedDays),estimate:value};
    if(state==='past_cut')return {...base,status:'past_cut'};
    if(elapsedDays<MIN_SCENARIO_DAYS)return {...base,status:'short_sample'};
    return {...base,status:'scenario',rate:round(value/elapsedDays),estimate:round(value*totalDays/elapsedDays)};
  };
  const extraction=report.extraction;
  const mines=Array.isArray(extraction?.mines)?extraction.mines:[];
  const byMine=['Peumo','Don Jaime'].map(name=>{
    const matches=mines.filter(m=>m.mine===name),m=matches.length===1?matches[0]:null;
    // Per-mine amounts originate from the unique exact-period canonical workbook.
    return row(name,m?.value,m?.unit,Boolean(extraction?.source&&m), 'reported_cumulative');
  });
  const mineTotal=row('Extracción total',extraction?.value,extraction?.unit,
    extraction?.state==='reported'&&Boolean(extraction?.source)&&mines.length===2&&mines.every(m=>m.unit===extraction.unit&&amount(m.value)), 'reported_cumulative');
  const plant=report.plant;
  const daily=plant?.daily??[];
  const fullPlant=plant?.unit==='TMS'&&plant?.state==='complete'&&plant.coveredDays===elapsedDays&&plant.expectedDays===elapsedDays&&
    daily.length===elapsedDays&&daily.every((d,i)=>d.day===new Date(Date.parse(start+'T12:00:00Z')+i*DAY).toISOString().slice(0,10)&&amount(d.treated));
  const plantRow=row('Planta · tratamiento',plant?.value,plant?.unit,fullPlant,'paired_shifts');
  return {start,through:report.through,end,asOf:today,elapsedDays,totalDays,remainingDays,daysAfterCut,state,
    rows:[mineTotal,...byMine,plantRow]};
}

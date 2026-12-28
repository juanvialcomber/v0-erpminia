import {sourceAgeDays} from './source-age.mjs';

export const REPORTED_STOCK_API='/api/produccion/source-cutoff';
const tons=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;

// Keep a stock observation independent from extraction and treatment periods.
export function reportedStockSnapshot(payload){
  if(payload?.coverage!=='partial_source_reported')return null;
  const stock=payload.stock;
  const cutoff=stock?.cutoff;
  const source=stock?.source;
  const age=sourceAgeDays(cutoff,payload.asOfChileDate);
  if(age===null||age<0||typeof source!=='string'||!source.trim())return null;
  const m=stock.monthToDate;
  const start=cutoff.slice(0,7)+'-01';
  const expectedDays=sourceAgeDays(start,cutoff);
  const signed=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
  const opening=tons(m?.openingTons),closing=tons(m?.closingTons),transport=tons(m?.transportTons),consumption=tons(m?.consumptionTons),adjustments=signed(m?.adjustmentsTons),residual=signed(m?.residualTons);
  // This flow has its own stock cutoff (tonnes reported, not certified dry
  // treatment). Use the existing calendar-bounded reconciler, never sum snapshots.
  const monthFlow=m?.start===start&&m.end===cutoff&&m.sourceCutoff===cutoff&&expectedDays!==null&&m.expectedDays===expectedDays+1&&
    [opening,closing,transport,consumption,adjustments,residual].every(v=>v!==null)&&closing===tons(stock.plantStockTons)?
    {start,through:cutoff,opening,transport,consumption,adjustments,residual,balancedDays:m.balancedDays,expectedDays:m.expectedDays}:null;
  return {
    cutoff,source,age,
    plant:stock.summary?.end===cutoff?tons(stock.plantStockTons):null,
    total:tons(stock.totalMineralStockTons),
    ...(monthFlow?{monthFlow}:{}),
  };
}

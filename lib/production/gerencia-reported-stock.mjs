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
  return {
    cutoff,source,age,
    plant:stock.summary?.end===cutoff?tons(stock.plantStockTons):null,
    total:tons(stock.totalMineralStockTons),
  };
}

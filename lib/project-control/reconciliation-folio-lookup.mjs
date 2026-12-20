export const RECONCILIATION_PAGE_SIZE = 50;
export const FOLIO_MAX_PAGES = 6;

export const normalizeFolio = (/** @type {string} */ value) => value.trim().toUpperCase();

/**
 * Scan a bounded number of authorized pages, never inferring a unique or absent folio from a partial scan.
 * @template {{folio?:string,record_key:string,line_key:string}} Row
 * @param {string} folio
 * @param {(offset:number)=>Promise<{total:number,rows:Row[]}>} readPage
 * @param {AbortSignal} signal
 * @returns {Promise<{matches:Row[], examined:number, total:number, complete:boolean}>}
 */
export async function findReconciliationFolio(folio, readPage, signal) {
  const target = normalizeFolio(folio);
  if(!target||target.length>100) throw new Error('Ingresa un folio válido.');
  /** @type {Row[]} */
  const matches=[];
  const keys=new Set();
  let total=0,examined=0,stable=true;
  for(let page=0;page<FOLIO_MAX_PAGES;page++){
    signal.throwIfAborted();
    const offset=page*RECONCILIATION_PAGE_SIZE;
    const next=await readPage(offset);
    signal.throwIfAborted();
    if(!Number.isSafeInteger(next.total)||next.total<0||!Array.isArray(next.rows)||next.rows.length>RECONCILIATION_PAGE_SIZE){
      throw new Error('El alcance de la búsqueda no se pudo verificar.');
    }
    if(page===0)total=next.total;
    if(next.total!==total||next.rows.length!==Math.max(0,Math.min(RECONCILIATION_PAGE_SIZE,total-offset)))stable=false;
    for(const row of next.rows){
      const key=row.record_key+':'+row.line_key;
      if(keys.has(key)){stable=false;continue;}
      keys.add(key);
      if(typeof row.folio==='string'&&normalizeFolio(row.folio)===target)matches.push(row);
    }
    examined=keys.size;
    if(!stable||offset+next.rows.length>=total)break;
  }
  return {matches,examined,total,complete:stable&&examined===total};
}

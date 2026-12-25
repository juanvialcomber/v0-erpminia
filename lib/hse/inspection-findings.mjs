export function inspectionFindingCount(value){
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 ? value:null;
}
export function summarizeInspectionFindings(rows){
  let total=0, unknown=0;
  for(const row of rows){
    const value=inspectionFindingCount(row.hallazgos_count);
    if(value===null || !Number.isSafeInteger(total+value))unknown++;
    else total+=value;
  }
  return {total:unknown===rows.length&&unknown>0?null:total,unknown};
}

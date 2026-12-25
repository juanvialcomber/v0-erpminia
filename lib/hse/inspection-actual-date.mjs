export class InspectionDateError extends Error {}
export function parseInspectionActualDate(value,status){
  const raw = value instanceof Date && Number.isFinite(value.getTime())
    ? value.toISOString().slice(0,10) : typeof value==='string'?value.trim():'';
  if(!raw && (value===null||value===undefined||typeof value==='string')){
    if(status==='realizada'||status==='cerrada')throw new InspectionDateError('Ingresa la fecha realizada; no se toma de la fecha planificada.');
    return null;
  }
  const dmy=raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const iso=dmy?`${dmy[3]}-${dmy[2].padStart(2,'0')}-${dmy[1].padStart(2,'0')}`:raw;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso))||new Date(iso).toISOString().slice(0,10)!==iso)
    throw new InspectionDateError('Fecha realizada inválida.');
  if(status==='planificada')throw new InspectionDateError('Una inspección planificada no debe tener fecha realizada.');
  return iso;
}

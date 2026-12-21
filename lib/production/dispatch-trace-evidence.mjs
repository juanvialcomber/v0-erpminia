// Only classify evidence present on the exact, already authorized shipment.
const text = (v) => typeof v==='string' && v.trim()!=='' ? v.trim() : null;
function amount(v) {
  if ((typeof v!=='number' && !(typeof v==='string' && /^\d+(?:\.\d+)?$/.test(v.trim()))) ||
      !Number.isFinite(Number(v)) || Number(v)<=0) return null;
  return Number(v);
}
export function dispatchOperationalDate(v) {
  const input=text(v);
  if (!input) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const t=Date.parse(input);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0,10)===input ? input : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(input) ||
      !dispatchOperationalDate(input.slice(0,10))) return null;
  const t=Date.parse(input);
  if (!Number.isFinite(t)) return null;
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
  const parts=Object.fromEntries(formatter.formatToParts(t).map(({type,value})=>[type,value]));
  return [parts.year,parts.month,parts.day].join('-');
}
export function dispatchTraceEvidence(shipment) {
  const raw=shipment.source_payload;
  const source=raw && typeof raw==='object' && !Array.isArray(raw) ? raw : {};
  const lot=typeof source.lot==='number'&&Number.isSafeInteger(source.lot)&&source.lot>0 ? String(source.lot):text(source.lot);
  const original=text(shipment.source_file);
  const row=shipment.source_row;
  const traceableRow=(typeof row==='number'||(typeof row==='string'&&/^\d+$/.test(row.trim())))&&Number.isSafeInteger(Number(row))&&Number(row)>0;
  return {
    date:dispatchOperationalDate(shipment.shipment_date),
    lot,
    plate:text(shipment.vehicle_plate_raw),
    destination:text(shipment.destination),
    reportedTons:amount(shipment.normalized_metric_tons),
    sourceReference:original&&text(shipment.source_sheet)&&traceableRow ? original+' / '+text(shipment.source_sheet)+' / fila '+Number(row) : null,
    // Shipment number and spreadsheet provenance do not establish a delivery guide or weigh ticket.
    hasVerifiedGuide:false,
    hasVerifiedWeighTicket:false,
  };
}

import { isCalendarDate } from './stock-reconciliation.mjs';

const DAY = 86400000;
const millis = date => Date.parse(date + 'T00:00:00Z');
export function stockTraceDates(start, end) {
  if (!isCalendarDate(start) || !isCalendarDate(end) || start > end) return null;
  const count = (millis(end) - millis(start)) / DAY + 1;
  return count <= 31 ? Array.from({ length: count }, (_, i) => new Date(millis(start) + i * DAY).toISOString().slice(0,10)) : null;
}
function fixed(value) {
  if (typeof value !== 'string' || !/^-?\d{1,15}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, tail = ''] = value.replace(/^-/, '').split('.');
  return BigInt(whole + tail.padEnd(6, '0')) * (value.startsWith('-') ? BigInt(-1) : BigInt(1));
}
function text(value) {
  if (value === null) return null;
  const negative = value < BigInt(0);
  const n = (negative ? -value : value).toString().padStart(7, '0');
  const tail = n.slice(-6).replace(/0+$/, '');
  return (negative ? '-' : '') + n.slice(0,-6) + (tail ? '.' + tail : '');
}
const nonnegative = value => value !== null && value >= BigInt(0);
const plus = (left,right) => left + right;

export function buildPlantStockTrace(dates, stockRows, transportRows, documents) {
  const byDate = (rows, date) => rows.filter(row => row.date === date);
  const parsed = dates.map(date => {
    const stock = byDate(stockRows, date);
    const transport = byDate(transportRows, date);
    const x = stock.length === 1 ? stock[0] : null;
    const t = transport.length === 1 ? transport[0] : null;
    const docs = x?.documentId && x?.hash ? documents.filter(d => d.id === x.documentId && d.hash === x.hash) : [];
    const doc = docs.length === 1 ? docs[0] : null;
    const hasLineage = doc?.file && x?.sheet?.trim() && Number.isSafeInteger(x.row) && x.row > 0;
    const source = hasLineage ? {file:doc.file,sheet:x.sheet.trim(),row:x.row,cells:x.cells || null} : null;
    const values = source ? [x.opening, x.receipts, x.consumption, x.closing].map(fixed) : [null,null,null,null];
    const stockValid = x?.status === 'reconciled' && values.every(nonnegative);
    const historical = t?.state === 'within_source_window' && isCalendarDate(t.cutoff) && date <= t.cutoff;
    const manual = t?.state === 'manual_evidence' && Number.isSafeInteger(Number(t.manualRows)) && Number(t.manualRows)>0;
    const candidate = historical || manual ? fixed(t.amount) : null;
    const moved = nonnegative(candidate) ? candidate : null;
    const [opening, receipts, consumption, closing] = stockValid ? values : [null,null,null,null];
    return {
      date, opening, receipts, consumption, closing, moved, source,
      balance: stockValid ? closing - opening - receipts + consumption : null,
      status: stock.length > 1 ? 'duplicate_stock' : !x ? 'missing_stock' : !stockValid ? 'unverified_stock' :
        transport.length > 1 || t?.state === 'historical_and_manual_evidence' ? 'transport_overlap' :
        moved === null ? 'missing_transport' : 'paired',
      transportSource: moved === null ? null : manual ? 'manual' : 'historical',
    };
  });
  const paired = parsed.filter(x => x.status === 'paired');
  const stockComplete = parsed.length > 0 && parsed.every(x => x.balance !== null);
  const sum = (rows, key) => rows.map(r => r[key]).reduce(plus, BigInt(0));
  const opening = stockComplete ? parsed[0].opening : null;
  const closing = stockComplete ? parsed.at(-1).closing : null;
  const continuity = stockComplete ? parsed.slice(1).map((x,i) => x.opening - parsed[i].closing).reduce(plus, BigInt(0)) : null;
  const receipts = stockComplete ? sum(parsed,'receipts') : null;
  const consumption = stockComplete ? sum(parsed,'consumption') : null;
  const moved = paired.length ? sum(paired,'moved') : null;
  const received = paired.length ? sum(paired,'receipts') : null;
  return {
    stock: {complete:stockComplete,days:parsed.filter(d=>d.balance!==null).length,opening:text(opening),closing:text(closing),
      receipts:text(receipts),consumption:text(consumption),continuity:text(continuity),
      residual:text(stockComplete ? closing - opening - receipts + consumption - continuity : null)},
    comparison: {days:paired.length,totalDays:parsed.length,moved:text(moved),received:text(received),
      nominalDelta:text(paired.length ? moved-received : null),
      discrepantDays:paired.filter(day=>day.moved!==day.receipts).length},
    daily: parsed.map(row => ({
      date:row.date,status:row.status,opening:text(row.opening),received:text(row.receipts),treatedAsConsumption:text(row.consumption),
      closing:text(row.closing),transported:text(row.moved),stockResidual:text(row.balance),source:row.source,
      nominalDelta:text(row.status==='paired'?row.moved-row.receipts:null),transportSource:row.transportSource,
    })),
  };
}

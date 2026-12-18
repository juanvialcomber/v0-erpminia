const UNIT=1_000_000n;
function decimal(value) {
  if (typeof value!=='string'||!/^\d{1,18}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*UNIT+BigInt(fraction.padEnd(6,'0'));
}
function decimalText(value) {
  const fraction=String(value%UNIT).padStart(6,'0').replace(/0+$/,'');
  return String(value/UNIT)+(fraction?'.'+fraction:'');
}
const one=value=>Array.isArray(value)?(value.length===1?value[0]:null):value;

// This is a history of exact issue records, not current balance or non-reversal proof.
export function voucherMovementEvidence(voucher,events,movements) {
  const lines=Array.isArray(voucher?.lines)?voucher.lines:[];
  if (!voucher?.id||!voucher.warehouseId||!Array.isArray(events)||!Array.isArray(movements)) return null;
  const byLine=new Map(lines.map(line=>[line.id,line]));
  const byMove=new Map(movements.map(m=>[m.id,m]));
  if (byLine.size!==lines.length||byMove.size!==movements.length) return null;
  const seenEvents=new Set(), seenMoves=new Set(), sums=new Map(), invalid=new Set();
  for (const e of events) {
    const line=byLine.get(e.lineId);
    if (!e.id||seenEvents.has(e.id)||!line) return null;
    seenEvents.add(e.id);
    const amount=decimal(e.eventQuantity);
    if (amount===null||amount<=0n) {invalid.add(line.id);continue;}
    const sum=sums.get(line.id)??{annotated:0n,written:0n,issueCount:0,withoutIssueCount:0};
    sums.set(line.id,sum);
    sum.annotated+=amount;
    if (e.movementId===null) {sum.withoutIssueCount++;continue;}
    if (!e.movementId||seenMoves.has(e.movementId)) return null;
    seenMoves.add(e.movementId);
    const move=byMove.get(e.movementId);
    if (!move||move.kind!=='issue'||move.refDoc!=='warehouse_consumption_voucher'||move.voucherId!==voucher.id
      || !voucher.workOrderId||move.workOrderId!==voucher.workOrderId || !line.productId || move.productId!==line.productId
      || one(move.position)?.warehouseId!==voucher.warehouseId||decimal(move.quantity)!==amount) {
      invalid.add(line.id);continue;
    }
    sum.written+=amount;sum.issueCount++;
  }
  return lines.map(line=>{
    const sum=sums.get(line.id);
    const delivered=decimal(line.delivered);
    if (invalid.has(line.id)||delivered===null||(sum && sum.annotated!==delivered)) return {lineId:line.id,state:'unavailable'};
    if (!sum||sum.issueCount===0) return {lineId:line.id,state:'not_linked'};
    return {lineId:line.id,state:'recorded',quantity:decimalText(sum.written),issueCount:sum.issueCount,withoutIssueCount:sum.withoutIssueCount};
  });
}

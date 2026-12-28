import { isCalendarDate } from '../production/stock-reconciliation.mjs';

const terminalOrders = new Set(['completed', 'closed', 'cancelled', 'canceled']);
const ignoredRequirements = new Set(['cancelled', 'canceled', 'fulfilled']);
const tracked = new Set(['procurement_needed', 'ordered', 'received']);
const cancelledRequests = new Set(['cancelled', 'canceled', 'rejected']);
const unitKey = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
function minor(value) {
  if (value == null) return null;
  const text = String(value);
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(text)) return null;
  const [whole, tail = ''] = text.split('.');
  return BigInt(whole + tail.padEnd(6, '0'));
}
function decimal(value) {
  const str = String(value).padStart(7, '0');
  return str.slice(0, -6) + (str.slice(-6) === '000000' ? '' : '.' + str.slice(-6).replace(/0+$/, ''));
}
export function isReplenishmentCandidate(row, {includeTrace=false} = {}) {
  if (includeTrace) return ['open','planned','in_progress'].includes(row.orderStatus) && !ignoredRequirements.has(row.status);
  return Boolean(row.orderStatus && !terminalOrders.has(row.orderStatus) && !ignoredRequirements.has(row.status) &&
    (tracked.has(row.status) || (minor(row.shortage) ?? BigInt(0)) > BigInt(0)));
}
const empty = (state, requestNumber = null) => ({ state, requestNumber, accepted: null, unit: null, ordered: null });
export function describeReplenishment(requirement, sourceLines, orderLines, receipts, options = {}) {
  const {includeTrace=false}=options;
  if (!isReplenishmentCandidate(requirement, options)) return null;
  if (!sourceLines || !orderLines || !receipts) return empty('unavailable');
  const matching = sourceLines.filter(row => row.requirementId === requirement.id && row.request?.scope !== 'uat');
  if (matching.some(row => !row.request || row.request.scope !== 'operational' || row.request.workOrderId !== requirement.workOrderId || row.productId !== requirement.productId)) return empty('review');
  const links = matching.filter(row => row.request.status && !cancelledRequests.has(row.request.status));
  if (!links.length) return empty(matching.length ? 'review' : 'not_linked');
  if (links.length !== 1) return empty('review');
  const link = links[0], folio = link.request.number;
  const orders = orderLines.filter(row => row.intakeLineId === link.id);
  if (!orders.length) return empty(['ordered','received','closed'].includes(link.request.status) ? 'review' : 'requested', folio);
  if (orders.length !== 1) return empty('review', folio);
  const order = orders[0];
  if (order.productId !== requirement.productId || !unitKey(link.unit) || unitKey(link.unit) !== unitKey(order.unit) ||
      !order.order || order.order.requestId !== link.requestId || !order.order.status || cancelledRequests.has(order.order.status)) return empty('review', folio);
  if (includeTrace && (!unitKey(requirement.unit) || unitKey(requirement.unit)!==unitKey(order.unit) ||
      order.order.workOrderId!==requirement.workOrderId || !order.id || !order.orderId || !order.order.number)) return empty('review',folio);
  const ordered = minor(order.ordered);
  if (ordered === null || ordered <= BigInt(0)) return empty('review', folio);
  const received = receipts.filter(row => row.orderLineId === order.id);
  const unique = new Set(), receiptLines=[];
  let accepted = BigInt(0), delivered = BigInt(0);
  for (const row of received) {
    const quantity = minor(row.accepted), physical = minor(row.received);
    if (!row.id || unique.has(row.id) || row.productId !== requirement.productId || row.receipt?.orderId !== order.orderId ||
        quantity === null || physical === null || quantity > physical) return empty('review', folio);
    if(includeTrace){
      const rejected=minor(row.rejected), ref=row.receipt;
      if(!ref.id || row.receiptId!==ref.id || typeof ref.number!=='string' || !ref.number.trim() ||
        typeof ref.receivedAt!=='string' || !Number.isFinite(Date.parse(ref.receivedAt)) || rejected===null || quantity+rejected>physical)
        return empty('review',folio);
      receiptLines.push({id:row.id,receiptNumber:ref.number,receivedAt:ref.receivedAt,
        received:decimal(physical),accepted:decimal(quantity),rejected:decimal(rejected)});
    }
    unique.add(row.id);
    accepted += quantity;
    delivered += physical;
  }
  if (delivered > ordered || (['received','closed'].includes(order.order.status) && accepted < ordered)) return empty('review', folio);
  return {
    state: accepted === ordered ? 'receipt_complete' : accepted > BigInt(0) ? 'receipt_partial' : 'ordered',
    requestNumber: folio, orderNumber: order.order.number, ordered: decimal(ordered),
    accepted: received.length ? decimal(accepted) : null, unit: order.unit,
    ...(includeTrace?{receiptLines}:{}),
  };
}

export function replenishmentWindow(due, today) {
  if (!isCalendarDate(due) || !isCalendarDate(today)) return 'undated';
  if (due < today) return 'overdue';
  const end = new Date(today + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() + (7 - end.getUTCDay()) % 7);
  return due <= end.toISOString().slice(0,10) ? 'this_week' : 'later';
}

const HISTORICAL=new Set(['completed','closed','cancelled']);
const OPEN=new Set(['open','in_progress']);

export function exactVoucherWorkOrder(workOrderId,record) {
  if (workOrderId===null) return {state:'not_linked'};
  if (typeof workOrderId!=='string'||!workOrderId || record?.id!==workOrderId ||
      typeof record.work_order_number!=='string'||!record.work_order_number.trim()) return {state:'unavailable'};
  const state=HISTORICAL.has(record.status)?'historical':OPEN.has(record.status)?'open':'status_unavailable';
  return {state,id:workOrderId,number:record.work_order_number.trim()};
}

export function verifiedVoucherWorkOrder(workOrderId,evidence) {
  if (workOrderId===null && evidence?.state==='not_linked') return {state:'not_linked'};
  if (typeof workOrderId!=='string'||!workOrderId || evidence?.id!==workOrderId ||
      !['open','historical','status_unavailable'].includes(evidence.state) ||
      typeof evidence.number!=='string'||!evidence.number.trim()) return {state:'unavailable'};
  return {state:evidence.state,id:workOrderId,number:evidence.number.trim()};
}

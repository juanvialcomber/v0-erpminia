export function parsePilotOrderNumber(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,49}$/.test(text) ? text : null;
}

const amount = value => {
  if (typeof value !== 'string' || !/^\d{1,24}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole,fraction=''] = value.split('.');
  return BigInt(whole)*1_000_000n+BigInt(fraction.padEnd(6,'0'));
};

function complete(page,limit) {
  if (page.error || !Array.isArray(page.data) || page.data.length!==page.count || page.data.length>limit) {
    throw new Error('Cobertura no comprobada');
  }
  return page.data;
}
export function exactCom02Order(page,number) {
  if (page.error || !Array.isArray(page.data) || !Number.isSafeInteger(page.count) || page.count<0 ||
      page.data.length!==Math.min(page.count,2)) throw new Error('OC no comprobada');
  if (page.count>1) return {state:'ambiguous'};
  if (page.count===0) return {state:'not_found'};
  const order=page.data[0];
  if (!order?.id || order.number!==number) throw new Error('OC inconsistente');
  return {state:'found',order};
}
export function projectCom02ReceiptReview(order,linePage,receiptPage) {
  const lines=complete(linePage,100);
  const detail=complete(receiptPage,150);
  const byLine=new Map();
  for (const row of lines) {
    if (!row.id || row.orderId!==order.id || byLine.has(row.id) || amount(row.ordered)===null) throw new Error('Línea de OC inconsistente');
    byLine.set(row.id,{id:row.id,sku:row.sku,description:row.description,unit:row.unit,ordered:row.ordered,receipts:[]});
  }
  const seen=new Set();
  for (const row of detail) {
    const line=byLine.get(row.orderLineId);
    const receipt=Array.isArray(row.receipt) ? (row.receipt.length===1?row.receipt[0]:null) : row.receipt;
    const [received,accepted,rejected]=[row.received,row.accepted,row.rejected].map(amount);
    const resolvedProduct=lines.find(candidate=>candidate.id===row.orderLineId)?.productId;
    if (!line || !row.id || seen.has(row.id) || !receipt?.id || receipt.id!==row.receiptId || receipt.orderId!==order.id ||
      received===null || accepted===null || rejected===null || accepted+rejected>received ||
      (resolvedProduct && row.productId && row.productId!==resolvedProduct)) throw new Error('Recepción inconsistente');
    seen.add(row.id);
    line.receipts.push({id:row.id,number:receipt.number,date:receipt.receivedAt,received:row.received,accepted:row.accepted,rejected:row.rejected});
  }
  return {state:'review',orderNumber:order.number,lines:[...byLine.values()]};
}

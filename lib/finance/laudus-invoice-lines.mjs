export const LAUDUS_LINE_PREVIEW_LIMIT = 20;

const label = (value, limit) => typeof value === 'string' ? value.trim().slice(0,limit)||null : null;
export function sourceInvoiceLinePreview(rows, total) {
  if (!Array.isArray(rows)||!Number.isSafeInteger(total)||total<0||rows.length!==Math.min(total,LAUDUS_LINE_PREVIEW_LIMIT)) {
    throw new Error('Cobertura de partidas no verificable');
  }
  return {
    total,
    truncated:total>rows.length,
    rows:rows.map(row=>({
      description:label(row.description,320),
      quantity:typeof row.quantity==='string'&&/^-?\d{1,30}(?:\.\d{1,16})?$/.test(row.quantity)?row.quantity:null,
      unit:label(row.unit,32),
    })),
  };
}
export function formatLaudusLineQuantity(quantity, unit) {
  if (typeof quantity!=='string'||! /^-?\d{1,30}(?:\.\d{1,16})?$/.test(quantity)) return 'Cantidad no informada';
  const [whole,decimal]=quantity.replace(/^-/,'').split('.');
  const fraction=decimal?.replace(/0+$/,'');
  return (quantity.startsWith('-')?'−':'')+BigInt(whole).toLocaleString('es-CL')+(fraction?','+fraction:'')+(unit?' '+unit:'');
}

export function parseDispatchReview(text) {
  if (typeof text !== 'string' || text.length > 131072) throw new Error('Archivo demasiado grande.');
  const batch = JSON.parse(text);
  const fail = () => { throw new Error('El archivo no tiene el formato de cotejo de Despacho.'); };
  const validText = (value, max) => typeof value === 'string' && value === value.trim()
    && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/.test(value);
  const date = v => {
    if (typeof v !== 'string' || !/^20\d{2}-\d\d-\d\d$/.test(v)) return false;
    const t = Date.parse(v);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0,10) === v;
  };
  if (!batch || batch.format !== 'motil-despacho-cotejo-v1' ||
      !validText(batch.sourceFile,150) || !validText(batch.sourceSheet,50) ||
      !validText(batch.receiver,90) || !Array.isArray(batch.rows) ||
      !batch.rows.length || batch.rows.length > 300) fail();
  const keys = new Set();
  const sourceRows = new Set();
  const kg = v => Number.isSafeInteger(v) && v > 0 && v <= 1000000;
  const rows = batch.rows.map(row => {
    if (!row || !date(row.date) || !validText(row.lot,40) ||
        !/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(row.lot) ||
        !Number.isSafeInteger(row.sourceRow) || row.sourceRow < 1 ||
        !kg(row.originWetKg) || !kg(row.destinationWetKg)) fail();
    const key = JSON.stringify([row.date,row.lot.toUpperCase()]);
    if (keys.has(key) || sourceRows.has(row.sourceRow)) throw new Error('Hay lotes o filas repetidos. No se cargó el cotejo.');
    keys.add(key);
    sourceRows.add(row.sourceRow);
    return {date:row.date,lot:row.lot,sourceRow:row.sourceRow,originWetKg:row.originWetKg,
      destinationWetKg:row.destinationWetKg,differenceKg:row.destinationWetKg-row.originWetKg};
  });
  return {sourceFile:batch.sourceFile,sourceSheet:batch.sourceSheet,receiver:batch.receiver,
    rows:rows.sort((a,b)=>a.date.localeCompare(b.date)||a.sourceRow-b.sourceRow)};
}

// This projection intentionally excludes counterparties, raw rows and weight values.
export function summarizeDispatchReview(review) {
  return {sourceFile:review.sourceFile,sourceSheet:review.sourceSheet,
    firstDay:review.rows[0].date,lastDay:review.rows.at(-1).date,lotRows:review.rows.length};
}

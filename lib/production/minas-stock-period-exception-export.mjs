// Export only the current visible period; missing values never become zero.
const validDay = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
};
const csvText = value => {
  const raw = String(value ?? '');
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
};
const statusLabel = status => status === 'difference' ? 'Diferencia de balance' : status === 'source_balanced' ? 'Revisar continuidad' : 'Falta evidencia';

export function buildMinasExceptionCsv(period) {
  if (!period || !validDay(period.start) || !validDay(period.end) || period.start > period.end ||
      !validDay(period.sourceCutoff) || period.end > period.sourceCutoff || !Array.isArray(period.exceptions) || !period.exceptions.length ||
      period.exceptions.some(entry => !validDay(entry?.date) || entry.date < period.start || entry.date > period.end)) return null;
  const header = ['Desde','Hasta','Planilla','Corte del archivo','Fecha','Estado','Ajuste de apertura (t)'];
  const rows = period.exceptions.map(entry => [
    ...[period.start,period.end,period.source,period.sourceCutoff,entry.date,statusLabel(entry.status)].map(csvText),
    typeof entry.adjustmentTons === 'number' && Number.isFinite(entry.adjustmentTons) ? String(entry.adjustmentTons) : '',
  ].join(','));
  return header.map(csvText).join(',') + '\r\n' + rows.join('\r\n') + '\r\n';
}

export function downloadMinasExceptionCsv(period) {
  const csv = buildMinasExceptionCsv(period);
  if (csv === null) return false;
  const url = URL.createObjectURL(new Blob(['\uFEFF',csv], {type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'minas-excepciones-' + period.start + '-' + period.end + '.csv';
  try {
    document.body.appendChild(link);
    link.click();
    return true;
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),0);
  }
}

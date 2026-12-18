// Structural check only. A cached Excel result is not approved project spending.
/**
 * @typedef {{cell: string, status: 'mixed_rows'|'same_row'|'missing'|'not_verifiable', range: string|null}} InvestmentAccumulation
 * @typedef {{value?: unknown, formula?: unknown, cached?: unknown}} SourceCell
 */
const localSum = /^=SUM\(\$?([A-Z]{1,3})\$?([1-9]\d{0,6}):\$?([A-Z]{1,3})\$?([1-9]\d{0,6})\)$/i;
const maxExcelColumn = 16_384;
const maxExcelRow = 1_048_576;

/** @param {string} column */
function columnNumber(column) {
  return [...column].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0);
}

/**
 * @param {number} row
 * @param {SourceCell|null|undefined} source
 * @param {boolean} rowVerified
 * @returns {InvestmentAccumulation}
 */
export function inspectInvestmentAccumulation(row, source, rowVerified) {
  const cell = 'B' + row;
  if (!rowVerified) return { cell, status: 'not_verifiable', range: null };
  if (!source || (source.formula == null && source.value == null && source.cached == null)) {
    return { cell, status: 'missing', range: null };
  }
  // Recognize a local, direct SUM only. Do not execute formulas or expose external references.
  const match = typeof source.formula === 'string' ? source.formula.trim().match(localSum) : null;
  if (!match) return { cell, status: 'not_verifiable', range: null };
  const start = match[1].toUpperCase(), end = match[3].toUpperCase();
  const top = Number(match[2]), bottom = Number(match[4]);
  if (columnNumber(start) > columnNumber(end) || columnNumber(end) > maxExcelColumn || top > bottom || bottom > maxExcelRow) {
    return { cell, status: 'not_verifiable', range: null };
  }
  if (columnNumber(start) <= 2) return { cell, status: 'not_verifiable', range: null };
  const range = start + top + ':' + end + bottom;
  if (top !== row || bottom !== row) return { cell, status: 'mixed_rows', range };
  return { cell, status: 'same_row', range };
}

export const investmentAccumulationLabels = Object.freeze({
  mixed_rows: 'Suma otra fila',
  same_row: 'Rango en la misma fila',
  missing: 'Acumulado no informado',
  not_verifiable: 'Acumulado no verificable',
});

/** @param {readonly InvestmentAccumulation[]} entries */
export function summarizeInvestmentAccumulations(entries) {
  const counts = { mixed_rows: 0, same_row: 0, missing: 0, not_verifiable: 0 };
  for (const entry of entries) counts[entry.status]++;
  return counts;
}

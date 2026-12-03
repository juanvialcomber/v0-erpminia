import { createHash } from 'node:crypto';
import XLSX from 'xlsx';

const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();
const round = (value: number) => Math.round(value * 1000) / 1000;
const dayMs = 86_400_000;
export const stockReviewFileLimit = 4 * 1024 * 1024;
type StockReviewStatus = 'incomplete' | 'difference' | 'matched';
type DayInput = {
  date: string; peumo: number | null; donJaime: number | null; transported: number | null;
  consumptionDelta: number | null; reported: number | null;
};

export function reconcileMineralStock(opening: number | null, source: DayInput[]) {
  let previous = opening;
  return source.map(day => {
    const expected: number | null = previous !== null && day.transported !== null && day.consumptionDelta !== null
      ? previous + day.transported + day.consumptionDelta : null;
    const calculated = expected === null ? null : round(expected);
    const difference = calculated !== null && day.reported !== null ? round(day.reported - calculated) : null;
    const status: StockReviewStatus = difference === null ? 'incomplete' : Math.abs(difference) > 0.001 ? 'difference' : 'matched';
    const result = { ...day, opening: previous === null ? null : round(previous), calculated, difference, status };
    // Never roll a missing or discrepant balance into a supposedly reconciled day.
    previous = status === 'matched' ? expected : null;
    return result;
  });
}

export function parseMineralStockReview(file: string, bytes: Buffer) {
  const match = /^NUEVA STOCK AL (\d{1,2}) DE ([A-Z]+)(?: DE)? (\d{4})\.XLSX$/.exec(normalize(file));
  if (!match || bytes.length > stockReviewFileLimit || !bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new Error('Selecciona el XLSX original «Nueva stock al …» de La Patagua (hasta 4 MiB).');
  }
  const [, day, month, year] = match;
  const monthIndex = months.indexOf(month);
  const timestamp = Date.UTC(Number(year), monthIndex, Number(day));
  if (monthIndex < 0 || new Date(timestamp).getUTCDate() !== Number(day) || Number(year) < 2000) {
    throw new Error('La fecha de corte del archivo no es válida.');
  }
  const cutoff = new Date(timestamp).toISOString().slice(0, 10);
  const names = XLSX.read(bytes, { type: 'buffer', bookSheets: true }).SheetNames as string[];
  const sheetName = names[0];
  if (!sheetName) throw new Error('El archivo no contiene una hoja semanal.');
  const week = normalize(sheetName);
  const weekMatch = /^(\d{1,2})(?:\s+[A-Z]+)?\s+AL\s+(\d{1,2})\s+([A-Z]+)\s+(\d{4})$/.exec(week);
  if (!weekMatch) throw new Error('La primera hoja no identifica claramente el período semanal.');
  const [, startDay, endDay, endMonth, endYear] = weekMatch;
  const possibleMonths = months.flatMap((label, index) => endMonth.length >= 3 && label.startsWith(endMonth) ? [index] : []);
  if (possibleMonths.length !== 1) throw new Error('No se reconoce el mes de la hoja semanal.');
  const end = Date.UTC(Number(endYear), possibleMonths[0], Number(endDay));
  const start = end - 6 * dayMs;
  if (new Date(end).getUTCDate() !== Number(endDay) || new Date(start).getUTCDate() !== Number(startDay) || timestamp < start || timestamp > end) {
    throw new Error('La primera hoja semanal no coincide con la fecha de corte del archivo.');
  }
  const sheet = XLSX.read(bytes, { type: 'buffer', sheets: [sheetName], sheetRows: 80 }).Sheets[sheetName];
  if (!sheet) throw new Error('No se pudo leer la hoja semanal.');
  const label = (cell: string) => typeof sheet[cell]?.v === 'string' ? normalize(String(sheet[cell].v)) : '';
  const number = (cell: string) => {
    const item = sheet[cell];
    return item?.t === 'n' && typeof item.v === 'number' && Number.isFinite(item.v) ? item.v : null;
  };
  const uniqueRow = (column: string, key: string) => {
    const rows = Array.from({ length: 80 }, (_, i) => i + 1).filter(row => label(`${column}${row}`) === key);
    if (rows.length !== 1) throw new Error(`La hoja debe identificar una sola fila «${key}».`);
    return rows[0];
  };
  const header = uniqueRow('B', 'STOCK INICIAL PLANTA');
  const references = {
    peumo: uniqueRow('C', 'TOTAL PEUMO'), donJaime: uniqueRow('C', 'TOTAL DON JAIME'),
    transported: uniqueRow('C', 'TOTAL TRANSPORTADO'), consumptionDelta: uniqueRow('C', 'CONSUMO PLANTA'),
    reported: uniqueRow('C', 'STOCK PLANTA'),
  };
  const openingCell = `C${header}`;
  const opening = number(openingCell);
  if (opening === null || opening < 0) throw new Error('Falta el saldo inicial o no es válido.');
  const input = 'DEFGHIJ'.split('').map((column, index) => {
    const instant = start + index * dayMs;
    const date = new Date(instant);
    if (number(`${column}${header}`) !== date.getUTCDate()) throw new Error('Las columnas diarias no coinciden con la semana indicada.');
    const read = (row: number) => number(`${column}${row}`);
    const amount = (row: number) => { const value = read(row); return value !== null && value >= 0 ? value : null; };
    const consumption = read(references.consumptionDelta);
    const hasConsumption = consumption !== null && consumption <= 0;
    // A calculated transport zero without a consumption observation cannot certify a day.
    const incoming = amount(references.transported);
    return {
      date: date.toISOString().slice(0, 10), column,
      peumo: amount(references.peumo), donJaime: amount(references.donJaime),
      transported: incoming === 0 && !hasConsumption ? null : incoming,
      consumptionDelta: hasConsumption ? consumption : null,
      reported: amount(references.reported),
    };
  }).filter(entry => entry.date <= cutoff);
  return {
    cutoff, sheetName, sourceFile: file, sha256: createHash('sha256').update(bytes).digest('hex'),
    openingCell, references, days: reconcileMineralStock(opening, input).map((entry, index) => ({ ...entry, column: input[index].column })),
  };
}

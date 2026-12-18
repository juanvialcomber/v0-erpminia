import type { CostCenter } from './daniel-reconciliation';

export const BUDGET_HEADERS = ['Año','Centro de costo','Monto anual CLP','Referencia'] as const;
export type BudgetPreviewLine = { row: number; year: number; code: string; center: string; amountClp: string; sourceReference: string };
export type BudgetPreview = { lines: BudgetPreviewLine[]; errors: string[]; totalClp: string | null };

function exactInteger(value: unknown): bigint | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value.trim())) return null;
  return BigInt(value.trim());
}

/** Strict template preview only. No formulas, guessed centers, duplicated lines or approvals. */
export function previewBudgetRows(
  rows: unknown[][],
  fiscalYear: number,
  centers: Pick<CostCenter,'id'|'cost_center_code'|'name'>[],
  formulaCells: readonly string[] = [],
): BudgetPreview {
  const errors: string[] = [];
  const lines: BudgetPreviewLine[] = [];
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2027 || fiscalYear > 2100) errors.push('Año presupuestario inválido.');
  if (formulaCells.length) errors.push('El archivo tiene fórmulas. Entrega valores explícitos para revisión.');
  if (!rows.length || rows.length > 501) errors.push('La plantilla debe contener un encabezado y hasta 500 partidas.');
  if (errors.length) return {lines,errors,totalClp:null};
  if (!rows[0] || rows[0].length !== BUDGET_HEADERS.length || !BUDGET_HEADERS.every((header,index) => rows[0][index] === header)) {
    errors.push('El encabezado no coincide con la plantilla Presupuesto.');
    return {lines, errors, totalClp:null};
  }
  const groups = new Map<string, typeof centers>();
  for (const center of centers) groups.set(center.cost_center_code, [...(groups.get(center.cost_center_code) ?? []), center]);
  const used = new Set<string>();
  for (let i=1;i<Math.min(rows.length,501);i++) {
    const line = rows[i];
    if (!line || line.every(value => value === null || value === undefined || value === '')) continue;
    const [year, rawCode, rawAmount, rawReference] = line;
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    const reference = typeof rawReference === 'string' ? rawReference.trim() : '';
    const matches = groups.get(code) ?? [];
    const amount = exactInteger(rawAmount);
    let issue = '';
    if (line.length !== 4) issue = 'Debe contener cuatro columnas.';
    else if (String(year) !== String(fiscalYear)) issue = 'El año no coincide con el seleccionado.';
    else if (!code || matches.length !== 1) issue = 'Centro de costo no identificado de forma inequívoca (usa código en texto).';
    else if (used.has(code)) issue = 'Centro de costo duplicado.';
    else if (amount === null || amount > BigInt('999999999999999')) issue = 'Monto CLP inválido; usa un entero no negativo sin separadores.';
    else if (!reference || reference.length > 500) issue = 'Se requiere una referencia documental de hasta 500 caracteres.';
    if (code) used.add(code);
    if (issue || amount === null) { errors.push('Fila ' + (i+1) + ': ' + issue); continue; }
    lines.push({row:i+1,year:fiscalYear,code,center:matches[0].name,amountClp:amount.toString(),sourceReference:reference});
  }
  if (!lines.length) errors.push('No hay partidas válidas.');
  return {lines,errors,totalClp:errors.length ? null : lines.reduce((sum,line)=>sum+BigInt(line.amountClp),BigInt(0)).toString()};
}

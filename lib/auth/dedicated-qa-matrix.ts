export type MatrixAccessLevel = 'ED' | 'LEC' | 'SR';

export const DEDICATED_QA_CARGO_ID = '27500a27-2557-4952-8bdb-332732b18103';
const qaReadModules = new Set(['mant_operaciones', 'fin_compras']);
const generalManagerReads = new Set(['prod_operaciones', 'prod_quimica', 'sos_medio_ambiente']);
const levels: MatrixAccessLevel[] = ['ED', 'LEC', 'SR'];

export function nextMatrixAccess(cargoId: string, moduleKey: string, current: MatrixAccessLevel, cargoName?: string): MatrixAccessLevel | null {
  if (cargoId !== DEDICATED_QA_CARGO_ID) {
    if(cargoName?.trim().toLowerCase()==='gerente general' && generalManagerReads.has(moduleKey)) return current === 'SR' ? 'LEC' : 'SR';
    return levels[(levels.indexOf(current) + 1) % levels.length];
  }
  if (!qaReadModules.has(moduleKey)) return null;
  return current === 'SR' ? 'LEC' : 'SR';
}

export function isAllowedMatrixRequest(cargoId: unknown, moduleKey: unknown, accessLevel: unknown, operation: unknown): boolean {
  if (cargoId !== DEDICATED_QA_CARGO_ID) return true;
  if (operation === 'delete') return true;
  if (operation !== 'upsert') return false;
  return accessLevel === 'SR' || (accessLevel === 'LEC' && typeof moduleKey === 'string' && qaReadModules.has(moduleKey));
}

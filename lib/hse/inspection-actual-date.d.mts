export class InspectionDateError extends Error {}
export function parseInspectionActualDate(value:unknown,status:'planificada'|'realizada'|'cerrada'):string|null;

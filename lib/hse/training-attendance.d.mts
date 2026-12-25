export class AttendanceValueError extends Error {}
export function parseTrainingAttendance(value:unknown):number|null;
export function trainingAttendanceLabel(status:unknown,value:unknown):string;

export type TrainingStatus='planificada'|'realizada'|'cancelada';
export class TrainingStatusError extends Error {}
export function parseTrainingStatus(value:unknown):TrainingStatus|null;
export function trainingImportPatch(status:TrainingStatus|null,attendance:number|null,existingStatus:unknown):{estado?:TrainingStatus;cantidad_asistentes?:number|null};

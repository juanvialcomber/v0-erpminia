export class AttendanceValueError extends Error {}
export function parseTrainingAttendance(value){
  if(value===null||value===undefined)return null;
  let count=value;
  if(typeof value==='string'){
    const cleaned=value.trim().replace(/^"(.*)"$/,'$1').trim();
    if(!cleaned)return null;
    if(!/^\d+$/.test(cleaned))throw new AttendanceValueError('Asistentes debe ser un entero no negativo, o quedar sin dato.');
    count=Number(cleaned);
  }
  if(typeof count!=='number'||!Number.isSafeInteger(count)||count<0||count>2147483647)
    throw new AttendanceValueError('Asistentes debe ser un entero no negativo, o quedar sin dato.');
  return count;
}
export function trainingAttendanceLabel(status,value){
  if(status==='cancelada')return 'No aplica';
  if(status!=='planificada'&&status!=='realizada')return 'Por verificar';
  let count;
  try{count=parseTrainingAttendance(value);}catch{return 'Sin dato';}
  if(count===null)return 'Sin dato';
  return status==='planificada'?`${count} previstos`:`${count} informados`;
}

export class TrainingStatusError extends Error {}
export function parseTrainingStatus(value){
  if(value===null||value===undefined)return null;
  if(typeof value!=='string')throw new TrainingStatusError('Estado de capacitación inválido.');
  const text=value.trim().replace(/^"(.*)"$/,'$1').trim().toLowerCase();
  if(!text)return null;
  if(['planificada','planificado','planeada','planeado','programada','programado'].includes(text))return 'planificada';
  if(['realizada','realizado'].includes(text))return 'realizada';
  if(['cancelada','cancelado'].includes(text))return 'cancelada';
  throw new TrainingStatusError('Estado de capacitación inválido. Usa planificada, realizada o cancelada.');
}
export function trainingImportPatch(incomingStatus,incomingAttendance,existingStatus){
  const patch={};
  if(incomingStatus!==null)patch.estado=incomingStatus;
  if(incomingAttendance!==null){patch.cantidad_asistentes=incomingAttendance;return patch;}
  if(incomingStatus===null)return patch;
  let prior=null;
  try{prior=parseTrainingStatus(existingStatus);}catch{}
  if(prior!==incomingStatus)patch.cantidad_asistentes=null;
  return patch;
}

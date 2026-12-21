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

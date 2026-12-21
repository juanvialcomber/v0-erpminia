import {isCalendarDate} from '../production/stock-reconciliation.mjs';

export const acceptanceBoardLabels=Object.freeze({
  accepted:'Aceptación registrada con referencia',
  missing:'Aceptación sin referencia',
  changes:'Correcciones solicitadas',
  pending:'Sin decisión registrada',
  unavailable:'Historial no verificable',
});
export const acceptanceBoardSteps=Object.freeze({
  accepted:'Abrir la referencia y comprobar el respaldo si se requiere validación documental.',
  missing:'Pedir la referencia al revisor antes de dar el respaldo por comprobado.',
  changes:'Revisar el comentario, acordar cómo resolverlo y volver a revisar.',
  pending:'Preparar la evidencia del área y coordinar el visto bueno.',
  unavailable:'Volver a consultar el historial. No tratarlo como una decisión pendiente.',
});

export function collectGanttAcceptanceCoverage(units,results) {
  const reviews=[],unavailableUnitKeys=[];
  for (const [index,unit] of units.entries()) {
    const result=results[index];
    const data=result?.status==='fulfilled'&&!result.value?.error?result.value?.data:null;
    if (!Array.isArray(data)||data.length>1||(data[0] && data[0].unit_key!==unit.key)) {
      unavailableUnitKeys.push(unit.key);continue;
    }
    if (data.length===1) {
      if (data[0]?.unit_key!==unit.key) unavailableUnitKeys.push(unit.key);
      else reviews.push(data[0]);
    }
  }
  return {reviews,unavailableUnitKeys};
}

export function acceptanceAreaFromQuery(units,values) {
  return Array.isArray(values)&&values.length===1&&units.some(unit=>unit.key===values[0])?values[0]:null;
}

const prepKeys=['data','flow','access','qa'];
const prepNames={data:'Archivos y datos',flow:'Tareas por faena',access:'Permisos por cargo',qa:'Prueba en producción'};
export const reviewSourceLabels=Object.freeze({
  available:'Indicadores disponibles',
  partial:'Indicadores parciales',
  unavailable:'Consulta no disponible',
  restricted:'Acceso restringido',
  unknown:'Sin indicador verificable',
});

export function acceptancePreparation(gates,sourceState){
  const sourceLabel=Object.hasOwn(reviewSourceLabels,sourceState)?reviewSourceLabels[sourceState]:reviewSourceLabels.unknown;
  const byKey=new Map();
  let valid=Array.isArray(gates);
  if(valid){
    for(const gate of gates){
      if(!prepKeys.includes(gate?.key))continue;
      if(byKey.has(gate.key)||!['verified','pending','blocked'].includes(gate.state))valid=false;
      byKey.set(gate.key,gate.state);
    }
  }
  if(!valid||byKey.size!==prepKeys.length)return {sourceLabel,planLabel:'Requisitos del plan no verificables',outstanding:null,nextLabel:null,nextState:null};
  const outstanding=prepKeys.filter(key=>byKey.get(key)!=='verified');
  const next=outstanding.find(key=>byKey.get(key)==='blocked')??outstanding[0];
  return {sourceLabel,planLabel:outstanding.length?`${outstanding.length} de ${prepKeys.length} requisitos del plan por resolver`:'Requisitos técnicos comprobados según el plan',
    outstanding:outstanding.length,nextLabel:next?prepNames[next]:null,nextState:next?byKey.get(next):null};
}

export function acceptanceAgendaCsv(rows,day,sourceAreas=[]) {
  if (!isCalendarDate(day)||!rows.length||rows.every(row=>row.state==='unavailable')) return null;
  const cell=value=>'"'+String(value??'N/D').replace(/^[\s\uFEFF]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const sourceByKey=new Map(sourceAreas.map(source=>[source.key,source.state]));
  const table=[['Jornada Chile','Área','Fin planificado','Estado de decisión','Referencia registrada','Seguimiento al corte','Fuente operacional','Requisitos del plan','Primero por resolver en el plan','Siguiente paso']];
  for (const row of rows) {
    const prep=acceptancePreparation(row.unit.gates,sourceByKey.get(row.unit.key));
    table.push([day,row.unit.name,row.due,acceptanceBoardLabels[row.state],
      row.state==='unavailable'?'No verificable':row.review?.evidence_reference?.trim()?'Sí, no validada por este reporte':'No registrada',
      row.state==='unavailable'||!row.due?'No verificable':row.pastPlanEnd?'Fin planificado superado':'—',
      prep.sourceLabel,prep.planLabel,prep.nextLabel,
      acceptanceBoardSteps[row.state]]);
  }
  return '\uFEFF'+table.map(row=>row.map(cell).join(';')).join('\r\n');
}

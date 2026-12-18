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

export function acceptanceAgendaCsv(rows,day) {
  if (!isCalendarDate(day)||!rows.length||rows.every(row=>row.state==='unavailable')) return null;
  const cell=value=>'"'+String(value??'N/D').replace(/^[\s\uFEFF]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const table=[['Jornada Chile','Área','Fin planificado','Estado de decisión','Referencia registrada','Seguimiento al corte','Siguiente paso']];
  for (const row of rows) {
    table.push([day,row.unit.name,row.due,acceptanceBoardLabels[row.state],
      row.state==='unavailable'?'No verificable':row.review?.evidence_reference?.trim()?'Sí, no validada por este reporte':'No registrada',
      row.state==='unavailable'||!row.due?'No verificable':row.pastPlanEnd?'Fin planificado superado':'—',
      acceptanceBoardSteps[row.state]]);
  }
  return '\uFEFF'+table.map(row=>row.map(cell).join(';')).join('\r\n');
}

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
  missing:'Sin registros en la consulta',
  conflict:'Fuente con inconsistencias',
  unknown:'Fuente no integrada en esta agenda',
});

// Project only already-authorized states. Do not fetch a separate document, count,
// path or metric to fill gaps in the agenda.
export function agendaOperationalSources(evidence){
  if(!evidence)return null;
  const mapped=[];
  for(const {key,state} of evidence.reviewAreas??[])mapped.push({key,state});
  const put=(key,state)=>{if(!mapped.some(source=>source.key===key))mapped.push({key,state});};
  const bucket=(value)=>value===null?'restricted':value?.state??'unavailable';
  {
    let mines=bucket(evidence.minas);
    if(evidence.minas){
      const states=[evidence.minas.stock?.state,evidence.minas.statistics?.state,evidence.minas.program?.state];
      const present=states.map(state=>['available','received','approved'].includes(state));
      mines=states.includes('conflict')?'conflict':present.every(Boolean)?'available':
        present.some(Boolean)?'partial':states.every(state=>state==='missing')?'missing':'unavailable';
    }
    put('minas',mines);
    put('compras',bucket(evidence.compras));
    put('planta',bucket(evidence.planta));
    put('finanzas',bucket(evidence.finanzas));
  }
  return mapped;
}

// No receipt means unavailable; a missing area in a real receipt means not integrated.
// Duplicate or unrecognized states fail closed instead of borrowing another area.
export function operationalSourceState(sources,key){
  if(!Array.isArray(sources))return 'unavailable';
  const matches=sources.filter(source=>source?.key===key);
  if(!matches.length)return 'unknown';
  if(matches.length!==1||!Object.hasOwn(reviewSourceLabels,matches[0].state))return 'unavailable';
  return matches[0].state;
}
export function summarizeOperationalSourceCoverage(units,sources){
  if(!Array.isArray(sources))return null;
  const result={total:units.length,available:0,partial:0,unavailable:0,restricted:0,missing:0,conflict:0,unknown:0};
  for(const unit of units)result[operationalSourceState(sources,unit.key)]++;
  return result;
}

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

export function acceptanceAgendaCsv(rows,day,sourceAreas=null) {
  if (!isCalendarDate(day)||!rows.length||rows.every(row=>row.state==='unavailable')) return null;
  const cell=value=>'"'+String(value??'N/D').replace(/^[\s\uFEFF]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const table=[['Jornada Chile','Área','Fin planificado','Estado de decisión','Referencia registrada','Seguimiento al corte','Fuente operacional','Requisitos del plan','Primero por resolver en el plan','Siguiente paso']];
  for (const row of rows) {
    const prep=acceptancePreparation(row.unit.gates,operationalSourceState(sourceAreas,row.unit.key));
    table.push([day,row.unit.name,row.due,acceptanceBoardLabels[row.state],
      row.state==='unavailable'?'No verificable':row.review?.evidence_reference?.trim()?'Sí, no validada por este reporte':'No registrada',
      row.state==='unavailable'||!row.due?'No verificable':row.pastPlanEnd?'Fin planificado superado':'—',
      prep.sourceLabel,prep.planLabel,prep.nextLabel,
      acceptanceBoardSteps[row.state]]);
  }
  return '\uFEFF'+table.map(row=>row.map(cell).join(';')).join('\r\n');
}

// Enabled areas are a server-side capability, distinct from the user's role.
export function acceptanceReviewCapability(enabled,reviewable,key){
  if(!Array.isArray(enabled)||!Array.isArray(reviewable))return {canReview:false,label:'No se pudo comprobar la habilitación de revisión.'};
  if(!enabled.includes(key))return {canReview:false,label:'El registro de aceptación de esta área aún no está habilitado.'};
  if(!reviewable.includes(key))return {canReview:false,label:'El área admite revisión, pero tu perfil es de solo consulta.'};
  return {canReview:true,label:'Tu perfil puede registrar la revisión de esta área.'};
}

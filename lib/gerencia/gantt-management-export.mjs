import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {shiftDay,weekStart} from './gantt-management-performance.mjs';

const areas={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const csvCell=value=>'"'+String(value??'N/D').replace(/^[\s\uFEFF]*[=+@-]/,"'$&").replaceAll('"','""')+'"';

// Only the current-week cohort can be combined with the risk and evidence from
// today's cutoff. No individual, commitment, source-record or document details.
export function managementSnapshotCsv(data) {
  const day=data?.day;
  const risk=data?.executiveRisk;
  if(!isCalendarDate(day)||risk?.day!==day)return null;
  const start=weekStart(day), end=shiftDay(start,6);
  const week=data.weeks.find(row=>row.start===start&&row.end===end&&row.cutoff===day&&row.partial);
  if(!week)return null;

  const rows=[['Corte Chile','Desde','Hasta','Sección','Área','Indicador','Valor','Alcance']];
  const add=(from,until,section,area,name,value,scope)=>rows.push([day,from,until,section,area,name,value,scope]);
  const weeklyScope='Semana en curso. Sólo compromisos con fecha límite ya exigible; no incluye los que vencen hoy.';
  for(const metrics of [{name:'Total',...week.summary},...week.modules]){
    for(const [label,value] of [
      ['Compromisos exigibles',metrics.due],
      ['Terminados al corte',metrics.completed],
      ['Terminados en plazo',metrics.onTime],
      ['Cierres verificados',data.verificationAvailable?metrics.verified:null],
      ['Vencidos',metrics.overdue],
      ['Bloqueados',metrics.blocked],
      ['Cumplimiento en plazo (%)',metrics.rate],
    ])add(start,day,'Desempeño semanal',metrics.name,label,value,weeklyScope);
  }

  const riskScope='Señales de compromisos activos al corte; un compromiso puede tener más de una señal.';
  add(day,day,'Riesgo actual','Total','Compromisos activos',risk.activeCount,'Compromisos Gantt registrados, no toda la operación.');
  for(const metrics of [{name:'Total',...risk.total},...risk.areas.map(row=>({...row,name:areas[row.key]??row.key}))]){
    for(const [label,value] of [
      ['Compromisos con señales (sin duplicar)',metrics.commitments],
      ['Atender hoy',metrics.today],
      ['Vencidos',metrics.overdue],
      ['Alertas tempranas',metrics.upcoming],
      ['Desviaciones persistentes',metrics.persistent],
    ])add(day,day,'Riesgo actual',metrics.name,label,value,riskScope);
    add(risk.recurrence.from,day,'Recurrencia histórica',metrics.name,'Indicadores recurrentes',metrics.recurring,
      'Ventana de '+risk.recurrence.days+' días; indicadores, no compromisos activos.');
  }
  add(risk.recurrence.from,day,'Recurrencia histórica','Total','Jornadas registradas',risk.recurrence.trackedDays,
    'La falta de registros no demuestra ausencia de excepciones.');
  const coverage=data.verificationAvailable?data.documentCoverage:null;
  const coverageScope='Cierres acumulados al corte, no sólo de esta semana. Excluye referencias manuales de los archivos comprobados.';
  for(const [label,value] of [
    ['Cierres con selector disponible',coverage?.eligible],
    ['Archivos comprobados al verificar',coverage?.checked],
    ['Cobertura documental (%)',coverage?.rate],
  ])add(null,day,'Cobertura documental','Total',label,value,coverageScope);

  return '\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
}

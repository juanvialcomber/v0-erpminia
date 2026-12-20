import {isCalendarDate} from '../production/stock-reconciliation.mjs';

const reviewSteps=new Map([
  ['ot-overdue',['Revisar la cola de OT vencidas.','Confirmar en cada OT el bloqueo registrado o el próximo paso y su responsable.']],
  ['materials-purchase',['Conciliar materiales marcados para compra.','Comprobar stock, reserva y solicitudes abiertas antes de levantar otra compra.']],
  ['credentials-expired',['Revisar credenciales vencidas con RRHH.','Confirmar la vigencia en el registro individual y quién gestiona la regularización.']],
  ['credentials-expiring',['Preparar las renovaciones próximas con RRHH.','Confirmar fecha de vencimiento y responsable antes de cerrar la revisión.']],
  ['competencies-expired',['Revisar competencias vencidas con RRHH.','Comprobar vigencia y respaldo de la competencia en el registro individual.']],
  ['training-overdue',['Revisar el plan de capacitaciones vencidas.','Contrastar fecha programada y respaldo de asistencia antes de marcar una capacitación como ejecutada.']],
  ['contract-progress',['Pedir actualización del avance contractual.','Solicitar al responsable un estado fechado y su respaldo; sin evidencia, mantener la revisión abierta.']],
  ['contract-file',['Verificar el expediente contractual.','Comprobar si existe un archivo vigente y si está vinculado al contrato correcto.']],
  ['contract-review',['Revisar las fechas de control contractual vencidas.','Confirmar responsable, próxima fecha de revisión y evidencia pendiente.']],
]);
const dayMs=86_400_000;
const startFrom=(date,length)=>new Date(Date.parse(date+'T12:00:00Z')-(length-1)*dayMs).toISOString().slice(0,10);
const verifiedDates=(entry,from,to)=>[...new Set((entry?.evidenceDays??[])
  .filter(date=>isCalendarDate(date)&&date>=from&&date<=to))].sort().reverse();

// Fixed, human-review suggestions, not causal inference or trend predictions.
export function buildFollowupRecommendations(periods){
  const recent=periods.find(row=>row.days===28);
  if(!recent||!isCalendarDate(recent.to)||recent.from!==startFrom(recent.to,28))return null;
  const extended=periods.find(row=>row.days===56&&row.to===recent.to&&row.from===startFrom(recent.to,56));
  const priorTo=startFrom(recent.from,2);
  const priorByCode=new Map((extended?.entries??[]).map(entry=>[entry.code,entry]));
  const recommendations=[];
  for(const entry of recent.entries){
    const dates=verifiedDates(entry,recent.from,recent.to);
    if(dates.length<2||!Number.isSafeInteger(entry.active)||entry.active<1||entry.active>entry.commitments)continue;
    const steps=reviewSteps.get(entry.code);
    if(!steps)continue;
    const [action,confirm]=steps;
    const prior=priorByCode.get(entry.code);
    const priorDates=extended&&prior?.module===entry.module?verifiedDates(prior,extended.from,priorTo):[];
    recommendations.push({
      code:entry.code,module:entry.module,label:entry.label,active:entry.active,dates,priorDates,action,confirm,
    });
  }
  recommendations.sort((a,b)=>b.dates.length-a.dates.length||b.active-a.active||b.dates[0].localeCompare(a.dates[0])||a.code.localeCompare(b.code));
  return {from:recent.from,to:recent.to,trackedDays:recent.trackedDays,excludedCommitments:recent.excludedCommitments,recommendations};
}

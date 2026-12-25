import { uuid } from '../bodega/voucher-input.mjs';
import { isCalendarDate } from '../production/stock-reconciliation.mjs';

export const SERVICE_CONFORMITY_PATH='/dashboard/traspasos/conformidad';
export const SERVICE_CONFORMITY_API='/api/gerencia/traspasos/conformidad';
export const SERVICE_ACTA_BUCKET='motil-service-actas';
export const SERVICE_ACTA_MAX=4*1024*1024;
export const SERVICE_OUTCOME_LABELS={
  accepted:'Conforme',partial:'Parcial',observed:'Observado',
};

export function serviceEnrollment(value) {
  const orderNumber=typeof value?.orderNumber==='string'?value.orderNumber.trim():'';
  return value?.serviceOnly===true && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$/.test(orderNumber)?{orderNumber}:null;
}

export function serviceConformityInput(form,today) {
  const orderId=form.get('orderId'), requestId=form.get('requestId'), rawPrevious=form.get('previousId');
  const previousId=rawPrevious===''?null:rawPrevious;
  const reviewedOn=form.get('reviewedOn'), outcome=form.get('outcome'), rawDetail=form.get('detail');
  const detail=typeof rawDetail==='string'?rawDetail.trim():'';
  const type=form.get('contractual');
  if(!uuid(orderId)||!uuid(requestId)||(previousId!==null&&!uuid(previousId))||
    typeof outcome!=='string'||!Object.hasOwn(SERVICE_OUTCOME_LABELS,outcome)||
    !isCalendarDate(reviewedOn)||reviewedOn>today||detail.length<8||detail.length>600||/[\p{Cc}\p{Cf}]/u.test(detail)||
    !['true','false'].includes(type)||(type==='true'&&outcome!=='observed')||form.get('confirmed')!=='true')return null;
  return {orderId,requestId,previousId,reviewedOn,outcome,detail,contractual:type==='true'};
}

export function serviceHandoff(outcome, contractual, receiver) {
  if(outcome==='observed'&&contractual)return {label:'Observación contractual',owner:'Legal',detail:'Revisar la observación con el área receptora. No autoriza un pago.'};
  if(outcome==='observed')return {label:'Servicio observado',owner:receiver,detail:'Resolver la observación y registrar una revisión nueva.'};
  if(outcome==='partial')return {label:'Conformidad parcial',owner:receiver,detail:'Falta completar el alcance. El acta parcial no cierra el servicio.'};
  if(outcome==='accepted')return {label:'Conformidad registrada',owner:'Compras y Finanzas',detail:'Consultar el acta. La aprobación financiera sigue separada y no está habilitada por este piloto.'};
  return {label:'Falta conformidad del servicio',owner:receiver,detail:'Registrar la revisión del servicio y adjuntar el acta en MOTIL.'};
}

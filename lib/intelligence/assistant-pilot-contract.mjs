import {parseVoucherFolio} from '../bodega/voucher-queue.mjs';

export const ASSISTANT_PILOT_PROMPTS=Object.freeze({
  inventory:'¿Qué falta para validar el piloto COM-02?',
  procurement:'¿Qué respaldo falta en el traspaso COM-02?',
  finance:'¿Qué falta verificar en la factura 55 de RPR?',
});

export function assistantPilotIntent(domain,question) {
  if (typeof question!=='string') return null;
  const text=question.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if (!/\b(que|cual|como|revisar|revisa|consultar|consulta|ver|muestra|estado|respaldo|acta|conformidad|folio)\b/.test(text)) return null;
  if (domain==='finance' && ((/\brpr\b/.test(text)&&/\bfactura\s+(?:n[°ºo.]?\s*)?55\b/.test(text))
    || (/\bfactura\b/.test(text)&&/\b49312\b/.test(text)))) return {kind:'rpr'};
  if (!['inventory','procurement'].includes(domain)) return null;
  if (domain==='inventory') {
    const ids=[...text.matchAll(/\bvc-([0-9]{1,19})(?![0-9a-z-]|[.,]\d)/g)].map(m=>parseVoucherFolio(m[1]));
    const bare=[...text.matchAll(/\bvale(?:\s+numero)?\s+([0-9]{1,19})(?![0-9a-z-]|[.,]\d)/g)].map(m=>parseVoucherFolio(m[1]));
    const all=[...ids,...bare];
    if (all.length||/\bvc-/.test(text)) return {
      kind:'voucher',
      folio:all.length===1?all[0]:null,
    };
  }
  return /\bcom[ -]?02\b/.test(text)?{kind:'com02'}:null;
}

const references={
  motil_pilot_com02:{href:'/dashboard/traspasos?caso=com02',label:'Abrir traspaso COM-02'},
  motil_pilot_rpr:{href:'/dashboard/finanzas/compras?facturaId=49312#consulta-laudus',label:'Abrir factura 55 en Finanzas'},
};
export function verifiedAssistantPilotLink(ref) {
  if (typeof ref?.source!=='string'||typeof ref.href!=='string') return null;
  if (Object.hasOwn(references,ref.source)) {
    const known=references[ref.source];
    return known.href===ref.href?{source:ref.source,...known}:null;
  }
  if (ref.source!=='motil_exact_voucher') return null;
  const prefix='/dashboard/bodega/vales?folio=';
  if (!ref.href.startsWith(prefix)) return null;
  const value=ref.href.slice(prefix.length),folio=parseVoucherFolio(value);
  return folio&&folio===value?{source:ref.source,href:prefix+folio,label:'Abrir el vale en Bodega'}:null;
}

export function assistantPilotSources(kind,live,folio) {
  if (kind==='rpr') return live?[verifiedAssistantPilotLink({source:'motil_pilot_rpr',href:references.motil_pilot_rpr.href})]:[];
  if (kind==='voucher') return live?[verifiedAssistantPilotLink({source:'motil_exact_voucher',href:'/dashboard/bodega/vales?folio='+folio})].filter(Boolean):[];
  return [verifiedAssistantPilotLink({source:'motil_pilot_com02',href:references.motil_pilot_com02.href})];
}

export function constanciaSignal(result) {
  if (result?.error||!result||!Object.hasOwn(result,'data')) return 'unavailable';
  if (result.data===null) return 'not_recorded';
  const at=result.data?.created_at;
  return typeof at==='string'&&Number.isFinite(Date.parse(at))?'recorded':'unavailable';
}

const recordCopy={
  recorded:'Hay una referencia anotada en la ficha. Falta contrastar su respaldo; no equivale a una aprobación.',
  not_recorded:'No encontré una constancia en esta ficha. Puede existir evidencia fuera de esta consulta.',
  unavailable:'No pude verificar el registro de constancias. No significa que no exista.',
};
export function renderPilotRead(kind,signal,{status=null,historical=null,movement=null}={}) {
  if (kind==='com02') return [
    'COM-02 · Traspaso a una OT real',
    recordCopy[signal],
    signal==='recorded'
      ?'Siguiente paso: Compras y Bodega contrastan la línea de OC, recepción, vale y salida de stock. Mantenimiento verifica la asignación a la misma OT.'
      :'Siguiente paso: Esteban y el responsable de la OT confirman el caso real, material, cantidad, unidad y receptor.',
  ].join('\n');
  if (kind==='rpr') return [
    'Factura 55 de RPR · Laudus confirma el vínculo de origen con la OC interna 29503.',
    recordCopy[signal],
    signal==='recorded'
      ?'Siguiente paso: Legal contrasta la referencia con el acta y el contrato. Finanzas revisa el pago por separado.'
      :'Siguiente paso: Ingeniería y el área solicitante verifican el acta o avance visado del servicio.',
    'Una recepción de materiales o un pago registrado no acreditan la conformidad del servicio.',
  ].join('\n');
  const labels={pending:'Por aprobar',approved:'Aprobado',delivered:'Marcado como entregado',rejected:'Rechazado',cancelled:'Anulado'};
  return [
    'Vale exacto de Bodega Central · '+(Object.hasOwn(labels,status)?labels[status]:'Estado no confirmado')+'.',
    historical===true?'La OT vinculada está cerrada o es histórica; eso no habilita un retiro.':null,
    movement===null?'La salida de stock no se pudo verificar desde esta consulta.':movement>0
      ?'Hay '+movement+(movement===1?' línea con salida histórica registrada.':' líneas con salida histórica registrada.')
      :'No se encontró una salida vinculada a las líneas consultadas.',
    'Siguiente paso: abrir el vale y contrastar la línea, el movimiento y la asignación a la OT. Esta lectura no verifica saldo actual, devoluciones ni recepción de una OC.',
  ].filter(Boolean).join('\n');
}

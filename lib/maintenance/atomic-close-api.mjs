// MB-10 candidate: one audited RPC, no client-side timer or evidence mutation.
export const ATOMIC_CLOSE_RPC = 'motil_close_work_order_preview_v1';
export const ATOMIC_CLOSE_PREVIEW_READY_RPC = 'motil_atomic_close_preview_ready_v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[a-z0-9]{20}$/;
const PRODUCTION_REF = 'ttlptyheuqeotadtcbaw';

export function atomicClosePreviewAllowed(env) {
  // This is a draft/isolated-preview integration, NOT a production feature flag.
  // No fallback to legacy closure, no implicit use of shared preview credentials.
  if (env.VERCEL_ENV !== 'preview' || env.MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED !== 'true') return false;
  const expected = env.MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF;
  if (typeof expected !== 'string' || !REF.test(expected) || expected === PRODUCTION_REF) return false;
  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
    const isProjectUrl=candidate=>{const parsed=new URL(candidate);return parsed.protocol==='https:'&&parsed.hostname===expected+'.supabase.co'&&!parsed.username&&!parsed.password&&!parsed.port&&parsed.pathname==='/'&&!parsed.search&&!parsed.hash;};
    if(!isProjectUrl(url.href))return false;
    // An alternative server URL or raw connection must not silently resolve
    // to a different project. Never reveal or log connection credentials.
    if(env.SUPABASE_URL&&!isProjectUrl(env.SUPABASE_URL))return false;
    for(const key of ['DATABASE_URL','POSTGRES_URL','POSTGRES_URL_NON_POOLING','POSTGRES_PRISMA_URL','SUPABASE_DB_URL','DIRECT_URL']){
      if(!env[key])continue;
      const db=new URL(env[key]);
      if(!['postgresql:','postgres:'].includes(db.protocol))return false;
      const direct=db.hostname==='db.'+expected+'.supabase.co';
      const pooled=db.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(db.username).endsWith('.'+expected);
      if(!direct&&!pooled)return false;
    }
    return true;
  } catch { return false; }
}

export function parseAtomicCloseRequest(body, organizationId, orderId) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      !UUID.test(organizationId) || !UUID.test(orderId) ||
      typeof body.request_id !== 'string' || !UUID.test(body.request_id))
    return {ok:false, status:400, body:{error:'Solicitud de cierre inválida. Actualiza y vuelve a intentarlo.',code:'CLOSE_INPUT_INVALID',retryable:false}};
  // The queue saves edits through the existing evidence/reading endpoints.
  // Do not re-send stale displayed duration, cause or preventive action at close.
  if (!Number.isSafeInteger(body.expected_previous_closure_sequence) || body.expected_previous_closure_sequence<0 ||
      Object.keys(body).some(key=>!['request_id','expected_previous_closure_sequence'].includes(key)))
    return {ok:false,status:400,body:{error:'Solicitud de cierre desactualizada. Actualiza la OT.',code:'CLOSE_INPUT_INVALID',retryable:false}};
  return {ok:true,args:{
    p_organization_id:organizationId.toLowerCase(),
    p_work_order_id:orderId.toLowerCase(),
    p_request_id:body.request_id.toLowerCase(),
    p_expected_previous_closure_sequence:body.expected_previous_closure_sequence,
  }};
}

const messages={
          ASSIGNMENT_PREVIEW_UNAVAILABLE:'La asignación segura no está habilitada.',
          ASSIGNMENT_ORDER_FROZEN:'La OT ya tiene ejecución o cierre y no admite reasignación.',
          ASSIGNMENT_PERSON_INVALID:'El responsable no está disponible como persona operativa activa.',
          ASSIGNMENT_SUPPORT_CONFLICT:'El responsable ya figura como apoyo o ese registro requiere revisión.',
          ASSIGNMENT_RPC_REQUIRED:'Usa la asignación autorizada de la OT.',
          ASSIGNMENT_PREIMAGE_CHANGED:'La asignación cambió. Actualiza antes de continuar.',
  CLOSE_ORDER_SCOPE_DENIED:'No se encontró una OT operativa dentro de tu organización.',
  CLOSE_WORKSHOP_DENIED:'La OT está fuera de tu faena.',
  EXTERNAL_COST_CUTOVER_REQUIRED:'El costo externo requiere reconciliar sus fuentes antes de registrar un nuevo servicio.',
  EXTERNAL_SERVICE_INVALID:'Proveedor, servicio y monto válido son obligatorios.',
  SUPPORT_ROSTER_REVIEW_REQUIRED:'La lista de apoyos necesita revisión antes de modificarla.',
  SUPPORT_HOURS_INVALID:'Indica horas mayores que cero, con hasta dos decimales.',
  SUPPORT_HAS_CANONICAL_LABOR:'Esta persona ya tiene mano de obra registrada. Gestiona sus horas en Mano de obra.',
  SUPPORT_HAS_RECORDED_HOURS:'No puedes quitar un apoyo que ya tiene horas registradas.',
  SUPPORT_ASSIGNED_RESPONSIBLE:'El responsable ya figura en la OT y no debe repetirse como apoyo.',
  SUPPORT_ALREADY_EXISTS:'El apoyo ya existe. Guarda sus horas desde su fila.',
  SUPPORT_LIMIT:'La OT alcanzó el máximo de apoyos.',
  LABOR_WORKER_INVALID:'La persona seleccionada no está activa en la organización.',
  FIELD_LABOR_INVALID:'Indica un intervalo y horas válidas.',
  CLOSE_ORDER_CHANGED:'La OT cambió de estado. Actualiza antes de guardar.',
  CLOSE_WASTE_STATUS_REGRESSION:'No se puede retroceder el estado del residuo.',
  CLOSE_WASTE_STORAGE_REQUIRED:'Indica el lugar de almacenamiento.',
  CLOSE_WASTE_DESTINATION_REQUIRED:'Indica el destino del residuo.',
  TIMER_RECOVERY_REQUIRED:'Confirma la fecha y hora real de pausa antes de cerrar la OT.',
  TIMER_ORDER_NOT_ACTIVE:'La OT ya no está disponible para registrar tiempo.',
  TIMER_ORDER_SCOPE_DENIED:'No se encontró una OT operativa dentro de tu organización.',
  TIMER_ACTOR_DENIED:'No tienes autorización para cambiar este cronómetro.',
  TIMER_WORKSHOP_DENIED:'La OT está fuera de tu faena.',
  CLOSE_ACTOR_DENIED:'No tienes autorización para cerrar esta OT.',
  CLOSE_IDENTITY_UNCONFIRMED:'No se pudo confirmar tu identidad operativa.',
  CLOSE_DELEGATION_DENIED:'La autorización de cierre no está vigente.',
  CLOSE_DECLARATION_ACTOR_DENIED:'La declaración de evidencia no corresponde a quien está cerrando.',
  CLOSE_ORDER_NOT_IN_PROGRESS:'La OT ya no está en curso. Actualiza su estado.',
  CLOSE_REQUEST_ALREADY_CONSUMED:'Esta solicitud ya corresponde a un cierre anterior. Actualiza la OT.',
  CLOSE_CYCLE_CHANGED:'La OT fue cerrada o reabierta desde que se preparó la solicitud. Actualiza y revisa su evidencia.',
  CLOSE_SCHEMA_RECONCILIATION_REQUIRED:'El cierre preventivo aún no está habilitado en este entorno.',
  CLOSE_PHOTO_REQUIRED:'Agrega al menos una foto de evidencia antes de cerrar.',
  CLOSE_FLUID_DECLARATION_REQUIRED:'Confirma los aceites/fluidos y residuos antes de cerrar.',
  CLOSE_FLUID_DECLARATION_STALE:'Los registros de aceites o residuos cambiaron. Confirma nuevamente.',
  CLOSE_WASTE_DECLARATION_INVALID:'La declaración de residuos no coincide con sus registros.',
  CLOSE_DELEGATED_TIMER_REQUIRED:'El cierre delegado requiere tiempo detenido y horas reales.',
  CLOSE_TIMER_UNVERIFIED:'No se pudo verificar el estado del temporizador.',
  CLOSE_MEASURED_DURATION_REQUIRED:'Registra las horas reales antes de cerrar.',
  CLOSE_INPUT_INVALID:'Solicitud de cierre inválida.',
  CLOSE_DURATION_INVALID:'Horas de trabajo inválidas.',
  CLOSE_PHOTO_REQUEST_CONFLICT:'La solicitud de foto no coincide con la evidencia registrada.',
  CLOSE_ASSET_REQUIRED:'La OT no tiene equipo canónico asociado.',
  CLOSE_LUBRICANT_POSITION_UNCONFIRMED:'Selecciona una posición única del lubricante en Bodega.',
  CLOSE_LUBRICANT_COST_INVALID:'No se pudo confirmar el costo del lubricante.'
};
const legacyMessages=new Set([
  'Orden no encontrada','Sin permisos','La orden ya está cerrada',
  'La orden no puede cerrarse sin equipo asociado','Registra la causa principal antes de cerrar',
  'Registra la acción preventiva antes de cerrar','Registra las horas reales antes de cerrar',
  'Completa todos los pasos del plan estándar antes de cerrar la OT',
  'Registra el horómetro o documenta por qué no está disponible antes de cerrar',
  'Hay servicios externos pendientes de aprobación','Hay registros de trabajo aún abiertos',
  'El costo externo está duplicado entre el campo legado y servicios externos; reconcilie antes de cerrar',
]);

export function atomicCloseUnavailable() {
  return {status:503,body:{error:'El cierre atómico no está habilitado en un entorno aislado y verificado.',code:'CLOSE_PREVIEW_UNAVAILABLE',retryable:true}};
}
export function atomicCloseUnknown() {
  return {status:503,body:{error:'No se pudo confirmar el resultado del cierre. Reintenta con la misma solicitud para comprobar si se registró.',code:'CLOSE_RESULT_UNKNOWN',retryable:true}};
}

export async function executeAtomicClose(rpc, parsed) {
  if (!parsed?.ok) return {status:parsed?.status??400,body:parsed?.body??{error:'Solicitud inválida.',retryable:false}};
  // Capability is read-only and fails closed; it is NOT set in production.
  try {
    const readiness=await rpc(ATOMIC_CLOSE_PREVIEW_READY_RPC);
    if (readiness.error || readiness.data!==true) return atomicCloseUnavailable();
  } catch {return atomicCloseUnavailable();}
  const args=parsed.args;
  let result;
  try { result=await rpc(ATOMIC_CLOSE_RPC,args); }
  catch { return atomicCloseUnknown(); }
  if (result?.error) {
    const error=result.error, code=String(error.message||'');
    if (code==='CLOSE_PREVIEW_UNAVAILABLE') return atomicCloseUnavailable();
    if (Object.hasOwn(messages, code)) {
      const http=error.code==='42501'?403:error.code==='22023'?400:409;
      return {status:http,body:{error:messages[code],code,retryable:false}};
    }
    if (error.code==='P0001' && legacyMessages.has(code))
      return {status:code==='Sin permisos'?403:409,body:{error:code,code:'CLOSE_LEGACY_GUARD',retryable:false}};
    // Missing function/schema, unrecognized error, lost response: never attempt legacy RPC
    // or assume rollback from a transport error.
    return atomicCloseUnknown();
  }
  const receipt=result?.data;
  const hours=typeof receipt?.actual_duration_hours==='number' || typeof receipt?.actual_duration_hours==='string'
    ? Number(receipt.actual_duration_hours):NaN;
  if (!receipt || receipt.order_id!==args.p_work_order_id || receipt.request_id!==args.p_request_id ||
      !/^\d+$/.test(String(receipt.event_id)) || String(receipt.event_id)==='0' ||
      typeof receipt.idempotent!=='boolean' || !Number.isFinite(hours) || hours<=0)
    return atomicCloseUnknown();
  // The receipt is the transaction proof. No post-commit reload failure can turn
  // committed closure into a reported failure or create a second event.
  return {status:200,body:{data:{id:receipt.order_id,status:'completed',actual_duration_hours:hours},
    receipt:{order_id:receipt.order_id,request_id:receipt.request_id,event_id:String(receipt.event_id),idempotent:receipt.idempotent},
    actual_duration_hours:hours,mttr:null,downtime_hours:null,availability_percentage:null,availability_status:'insufficient_evidence'}};
}

export function atomicWriterError(error){
  const code=String(error?.message||'');
  if(Object.hasOwn(messages,code))return {status:['EXTERNAL_COST_CUTOVER_REQUIRED','ASSIGNMENT_PREVIEW_UNAVAILABLE'].includes(code)?503:error.code==='42501'?403:['22023','22007','22008'].includes(error.code)?400:409,body:{error:messages[code],code}};
  return {status:503,body:{error:'No se pudo confirmar la escritura. Actualiza la OT antes de reintentar.'}};
}
export function equalEvidenceSignature(a,b){
  function canonical(value){
    if(Array.isArray(value))return value.map(canonical);
    if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
    return value;
  }
  return a!=null&&b!=null&&JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
}

import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from './atomic-close-api.mjs';

export async function standardPlanAuthoringRpc(supabase:any,name:string,args:Record<string,unknown>) {
  if (process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)) throw new Error('CLOSE_PREVIEW_UNAVAILABLE');
  const ready=await supabase.rpc('motil_standard_plan_authoring_preview_ready_v1');
  if(ready.error||ready.data!==true) throw new Error('CLOSE_PREVIEW_UNAVAILABLE');
  const result=await supabase.rpc(name,args);
  if(result.error) throw result.error;
  if(result.data===null||result.data===undefined) throw new Error('STANDARD_PLAN_RESULT_UNKNOWN');
  return result.data;
}

export function standardPlanAuthoringError(error:unknown) {
  const code=String((error as {message?:string})?.message||'');
  const messages:Record<string,string>={
    STANDARD_PLAN_NOT_FOUND:'Plan estándar no encontrado en la organización.',
    STANDARD_PLAN_NOT_DRAFT:'Sólo se editan planes propuestos.',
    STANDARD_PLAN_BOUND:'El plan tiene aplicaciones o ejecución registrada. No se puede cambiar su estado.',
    STANDARD_PLAN_BINDING_CHANGED:'La vinculación preventiva cambió o existe otro plan activo. Actualiza antes de continuar.',
    STANDARD_PLAN_EMPTY:'Ariel debe completar el procedimiento antes de aprobar: agrega al menos un paso válido.',
    STANDARD_PLAN_INPUT_INVALID:'Revisa los campos, cantidades y tiempos del plan estándar.',
    STANDARD_PLAN_PRODUCT_NOT_FOUND:'Producto canónico no encontrado o inactivo en la organización.',
    STANDARD_PLAN_ASSET_NOT_FOUND:'No se encontró el equipo canónico de la organización.',
    STANDARD_PLAN_BOM_INVALID:'La línea BOM no está aprobada para el contexto indicado.',
    STANDARD_PLAN_DUPLICATE_MATERIAL:'Ese producto ya está incluido en el plan.',
    STANDARD_PLAN_DUPLICATE_CODE:'Ese código ya está registrado. Actualiza y comprueba el plan.',
  };
  if(code==='CLOSE_PREVIEW_UNAVAILABLE')return atomicCloseUnavailable();
  if(Object.hasOwn(messages,code))return {status:code==='STANDARD_PLAN_INPUT_INVALID'?400:code==='STANDARD_PLAN_NOT_FOUND'?404:409,body:{error:messages[code],code}};
  return atomicWriterError(error);
}

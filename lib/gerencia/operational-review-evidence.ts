import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, isAdminRole, type ModuleAccessMap } from '@/lib/api/module-access';
import { canReadGanttEvidence } from './gantt-live-evidence.mjs';
import {exceptionSourceQuery} from './exception-source-query';
import { readEvidenceMetrics } from './operational-review-evidence.mjs';

export type ReviewMetric = {label:string; value:number|null};
export type ReviewAreaEvidence = {key:string; name:string; state:'available'|'partial'|'unavailable'|'restricted'; metrics:ReviewMetric[]; href:string; note:string};
export type ReviewEvidence = ReviewAreaEvidence[];

export async function readOperationalReviewEvidence(context:OrganizationSuccessContext,matrix:ModuleAccessMap,day:string):Promise<ReviewEvidence> {
  const admin=isAdminRole(context.role);
  const can=(key:string)=>admin||canReadGanttEvidence(matrix[key]);
  const scoped=(table:string)=>context.supabase.from(table).select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId);
  async function area(key:string,name:string,href:string,note:string,allowed:boolean,load:()=>Promise<Record<string,number|null>>):Promise<ReviewAreaEvidence>{
    if(!allowed)return {key,name,href,note,state:'restricted',metrics:[]};
    try {
      const metrics=Object.entries(await load()).map(([label,value])=>({label,value}));
      const known=metrics.filter(m=>m.value!==null).length;
      return {key,name,href,note,metrics,state:known===metrics.length?'available':known===0?'unavailable':'partial'};
    }catch{return {key,name,href,note,state:'unavailable',metrics:[]};}
  }
  return Promise.all([
    area('mantenimiento','Mantenimiento','/dashboard/mantenimiento/ordenes-trabajo',
      'OT operacionales con estado registrado; excluye órdenes históricas. Las fechas no acreditan retorno a servicio.',
      can(MODULE_KEYS.MANT_GERENCIAL),()=>readEvidenceMetrics({
        'OT activas':scoped('maintenance_work_orders').not('created_by','is',null).in('status',['open','assigned','pending','planned','in_progress']),
        'OT activas con fecha vencida':exceptionSourceQuery(context,'ot-overdue',day,true),
      })),
    area('bodega','Bodega','/dashboard/bodega/materiales-mantenimiento',
      'Requerimientos registrados, incluidos históricos. El estado de compra no demuestra faltante físico ni una entrega.',
      can(MODULE_KEYS.BODEGA_INVENTARIO),()=>readEvidenceMetrics({
        'Requerimientos no cancelados':scoped('work_order_material_requirements').neq('status','cancelled'),
        'Marcados para compra':exceptionSourceQuery(context,'materials-purchase',day,true),
      })),
    area('rrhh','RRHH','/dashboard/rrhh',
      'Fechas de los registros existentes; no acredita habilitación ni cobertura de toda la dotación.',
      ['superadmin','admin','manager'].includes(String(context.role||'').toLowerCase()),()=>readEvidenceMetrics({
        'Credenciales vencidas':exceptionSourceQuery(context,'credentials-expired',day,true),
        'Credenciales próximas a vencer':exceptionSourceQuery(context,'credentials-expiring',day,true),
        'Competencias vencidas':exceptionSourceQuery(context,'competencies-expired',day,true),
      })),
    area('hse','HSE','/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones',
      'Cursos planificados y su fecha. La asistencia y la habilitación deben revisarse con sus respaldos.',
      can(MODULE_KEYS.HSE_CAPACITACIONES),()=>readEvidenceMetrics({
        'Capacitaciones planificadas':scoped('sostenibilidad_capacitaciones').eq('estado','planificada'),
        'Planificadas con fecha vencida':exceptionSourceQuery(context,'training-overdue',day,true),
      })),
    area('legal','Legal','/dashboard/legal/control-contractual',
      'Contratos registrados; la falta de evidencia o una fecha vencida requiere revisión del responsable.',
      can(MODULE_KEYS.LEGAL_MODULO),()=>readEvidenceMetrics({
        'Contratos sin avance informado':exceptionSourceQuery(context,'contract-progress',day,true),
        'Sin archivo contractual registrado':exceptionSourceQuery(context,'contract-file',day,true),
        'Revisión con fecha pasada':exceptionSourceQuery(context,'contract-review',day,true),
      })),
  ]);
}

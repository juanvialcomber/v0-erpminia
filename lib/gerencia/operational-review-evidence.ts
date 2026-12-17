import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, isAdminRole, type ModuleAccessMap } from '@/lib/api/module-access';
import { canReadGanttEvidence } from './gantt-live-evidence.mjs';
import { readEvidenceMetrics } from './operational-review-evidence.mjs';

export type ReviewMetric = {label:string; value:number|null};
export type ReviewAreaEvidence = {key:string; name:string; state:'available'|'partial'|'unavailable'|'restricted'; metrics:ReviewMetric[]; href:string; note:string};
export type ReviewEvidence = ReviewAreaEvidence[];

export async function readOperationalReviewEvidence(context:OrganizationSuccessContext,matrix:ModuleAccessMap,day:string):Promise<ReviewEvidence> {
  const admin=isAdminRole(context.role);
  const can=(key:string)=>admin||canReadGanttEvidence(matrix[key]);
  const scoped=(table:string)=>context.supabase.from(table).select('id',{count:'exact',head:true}).eq('organization_id',context.organizationId);
  const in30=new Date(Date.parse(day+'T12:00:00Z')+30*86400000).toISOString().slice(0,10);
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
        'OT activas con fecha vencida':scoped('maintenance_work_orders').not('created_by','is',null).in('status',['open','assigned','pending','planned','in_progress']).lt('scheduled_date',day),
      })),
    area('bodega','Bodega','/dashboard/bodega/materiales-mantenimiento',
      'Requerimientos registrados, incluidos históricos. El estado de compra no demuestra faltante físico ni una entrega.',
      can(MODULE_KEYS.BODEGA_INVENTARIO),()=>readEvidenceMetrics({
        'Requerimientos no cancelados':scoped('work_order_material_requirements').neq('status','cancelled'),
        'Marcados para compra':scoped('work_order_material_requirements').eq('status','procurement_needed'),
      })),
    area('rrhh','RRHH','/dashboard/rrhh',
      'Fechas de los registros existentes; no acredita habilitación ni cobertura de toda la dotación.',
      ['superadmin','admin','manager'].includes(String(context.role||'').toLowerCase()),()=>readEvidenceMetrics({
        'Credenciales vencidas':scoped('person_credentials').lt('expires_at',day),
        'Credenciales próximas a vencer':scoped('person_credentials').gte('expires_at',day).lte('expires_at',in30),
        'Competencias vencidas':scoped('person_competencies').lt('expires_at',day),
      })),
    area('hse','HSE','/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones',
      'Cursos planificados y su fecha. La asistencia y la habilitación deben revisarse con sus respaldos.',
      can(MODULE_KEYS.HSE_CAPACITACIONES),()=>readEvidenceMetrics({
        'Capacitaciones planificadas':scoped('sostenibilidad_capacitaciones').eq('estado','planificada'),
        'Planificadas con fecha vencida':scoped('sostenibilidad_capacitaciones').eq('estado','planificada').lt('fecha_programada',day),
      })),
    area('legal','Legal','/dashboard/legal/control-contractual',
      'Contratos registrados; la falta de evidencia o una fecha vencida requiere revisión del responsable.',
      can(MODULE_KEYS.LEGAL_MODULO),()=>readEvidenceMetrics({
        'Contratos sin avance informado':scoped('contracts').is('execution_percentage',null),
        'Sin archivo contractual registrado':scoped('contracts').is('file_url',null),
        'Revisión con fecha pasada':scoped('contracts').lt('review_due_date',day),
      })),
  ]);
}

import 'server-only';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';

const active=['open','assigned','pending','planned','in_progress'];
export const exceptionSources={
  'ot-overdue':{table:'maintenance_work_orders',columns:'id,work_order_number,title,status,scheduled_date',label:'work_order_number',detail:'title',date:'scheduled_date'},
  'materials-purchase':{table:'work_order_material_requirements',columns:'id,work_order_id,status,required_date',label:'id',detail:'work_order_id',date:'required_date'},
  'credentials-expired':{table:'person_credentials',columns:'id,expires_at',label:'id',detail:null,date:'expires_at'},
  'credentials-expiring':{table:'person_credentials',columns:'id,expires_at',label:'id',detail:null,date:'expires_at'},
  'competencies-expired':{table:'person_competencies',columns:'id,expires_at',label:'id',detail:null,date:'expires_at'},
  'training-overdue':{table:'sostenibilidad_capacitaciones',columns:'id,estado,fecha_programada',label:'id',detail:'estado',date:'fecha_programada'},
  'contract-progress':{table:'contracts',columns:'id,contract_number,title',label:'contract_number',detail:'title',date:null},
  'contract-file':{table:'contracts',columns:'id,contract_number,title',label:'contract_number',detail:'title',date:null},
  'contract-review':{table:'contracts',columns:'id,contract_number,title,review_due_date',label:'contract_number',detail:'title',date:'review_due_date'},
} as const;
export type ExceptionCode=keyof typeof exceptionSources;
export function isExceptionCode(code:string):code is ExceptionCode{return Object.prototype.hasOwnProperty.call(exceptionSources,code);}
export function exceptionSourceQuery(ctx:OrganizationSuccessContext,code:ExceptionCode,day:string,head=false,idsOnly=false){
  const source=exceptionSources[code];
  const q=ctx.supabase.from(source.table).select(head||idsOnly?'id':source.columns,{count:'exact',head}).eq('organization_id',ctx.organizationId);
  switch(code){
    case 'ot-overdue':return q.not('created_by','is',null).in('status',active).lt('scheduled_date',day);
    case 'materials-purchase':return q.eq('status','procurement_needed');
    case 'credentials-expired':case 'competencies-expired':return q.lt('expires_at',day);
    case 'credentials-expiring':return q.gte('expires_at',day).lte('expires_at',new Date(Date.parse(day+'T12:00:00Z')+30*86400000).toISOString().slice(0,10));
    case 'training-overdue':return q.eq('estado','planificada').lt('fecha_programada',day);
    case 'contract-progress':return q.is('execution_percentage',null);
    case 'contract-file':return q.is('file_url',null);
    case 'contract-review':return q.lt('review_due_date',day);
  }
}

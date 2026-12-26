export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { canSignDelegatedClosure } from '@/lib/maintenance/work-order-close-delegation';
import { resolveWorkshopHeadScope, workshopHeadCanAccessOrder } from '@/lib/maintenance/workshop-site-scope';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Legacy mobile clients must never mark OT completed directly or claim a local
// photo filename was uploaded. Resolve only an authorized OT; send its canonical path.
export async function POST(request: NextRequest) {
 const context=await getOrganizationContext(request);
 if(!context.ok)return context.response;
 const body=await request.json().catch(()=>null);
 if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Solicitud inválida.'},{status:400});
 const id=typeof body.workOrderId==='string'?body.workOrderId.trim():'';
 const number=typeof body.workOrderNumber==='string'?body.workOrderNumber.trim():'';
 if((!id&&!number)||(id&&!uuid.test(id))||number.length>120)return NextResponse.json({error:'Se requiere una OT válida.'},{status:400});
 try {
   let query=context.supabase.from('maintenance_work_orders')
     .select('id,status,created_by,workshop_site,assigned_person_id')
     .eq('organization_id',context.organizationId);
   if(id)query=query.eq('id',id);
   if(number)query=query.eq('work_order_number',number);
   const {data:order,error}=await query.maybeSingle();
   if(error)return NextResponse.json({error:'No se pudo verificar la OT.'},{status:503});
   if(!order||!order.created_by)return NextResponse.json({error:'No se encontró una OT operativa.'},{status:404});
   const workshop=await resolveWorkshopHeadScope(context);
   if(!workshopHeadCanAccessOrder(workshop,order))return NextResponse.json({error:'OT fuera de tu faena.'},{status:403});
   const execution=await requireAssignedMaintenanceExecution(context,order.id);
   const level=await getModuleAccessLevel(context.userId,context.role,MODULE_KEYS.MANT_OPERACIONES);
   const delegated=order.status==='in_progress'&&await canSignDelegatedClosure(context,order.id);
   if(!execution.ok&&!delegated&&!(context.role!=='tecnico'&&(level==='ED'||level==='LEC')))return NextResponse.json({error:'No tienes acceso a esta OT.'},{status:403});
   const detailPath='/dashboard/mantenimiento/ordenes-trabajo/'+encodeURIComponent(order.id);
   const closurePath=order.status==='in_progress'&&(execution.ok||delegated)
     ? '/dashboard/mantenimiento/ordenes-trabajo/cierre?workOrderId='+encodeURIComponent(order.id):detailPath;
   return NextResponse.json({error:'Continúa el trabajo en la ficha de la OT y en su flujo de cierre autorizado. No se registró ningún cierre ni foto.',code:'CLOSE_CANONICAL_FLOW_REQUIRED',workOrderId:order.id,closurePath},{status:409});
 } catch {return NextResponse.json({error:'No se pudo verificar la OT.'},{status:503});}
}


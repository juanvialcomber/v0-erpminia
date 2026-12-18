import 'server-only';

import {NextRequest} from 'next/server';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {voucherContext} from '@/lib/bodega/voucher-context';
import {readVoucherMovementEvidence} from '@/lib/bodega/read-voucher-movement-evidence';
import {parseVoucherFolio} from '@/lib/bodega/voucher-queue.mjs';
import {HANDOFF_PILOT_ORG} from '@/lib/gerencia/os-handoff-pilots.mjs';
import {RPR_LAUDUS_KEYS,rprLaudusTrace} from '@/lib/legal/rpr-contract-dossier.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {assistantPilotSources,constanciaSignal,renderPilotRead,type AssistantPilotIntent} from './assistant-pilot-contract.mjs';

const historicalStates=new Set(['completed','closed','cancelled']);
const training=/\b(?:prueba\s+motil|uat)\b/iu;
const stamp=()=> '\nConsulta: '+currentChileDate()+' (Chile).';
function result(answer:string,evidenceRefs:ReturnType<typeof assistantPilotSources>=[],toolsUsed:string[]=[]){
  return {answer:answer+stamp(),evidenceRefs,toolsUsed:toolsUsed.map(name=>({name,mode:'read' as const})),sources:[],model:null};
}
async function constancia(context:OrganizationSuccessContext,key:'com02'|'servicio'){
  try {
    const read=await context.supabase.from('os_handoff_constancias_v1').select('created_at')
      .eq('organization_id',context.organizationId).eq('case_key',key)
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
    return constanciaSignal(read);
  } catch { return 'unavailable' as const; }
}

export async function readAssistantPilot(context:OrganizationSuccessContext,request:NextRequest,intent:AssistantPilotIntent) {
  if(context.organizationId!==HANDOFF_PILOT_ORG)return result('Este piloto no está disponible para tu organización.');
  if(intent.kind==='com02'){
    const signal=await constancia(context,'com02');
    return result(renderPilotRead('com02',signal),assistantPilotSources('com02',true),
      signal==='unavailable'?[]:['read_pilot_handoff']);
  }
  if(intent.kind==='rpr'){
    try{
      const org=context.organizationId,db=context.supabase;
      const [invoice,origins,signal]=await Promise.all([
        db.schema('integration').from('laudus_purchase_invoices').select('external_id,doc_number,supplier_external_id')
          .eq('organization_id',org).eq('external_id',RPR_LAUDUS_KEYS.invoiceId).maybeSingle(),
        db.from('motil_laudus_order_trace_service_v1').select('invoice_external_id',{count:'exact',head:true})
          .eq('organization_id',org).eq('invoice_external_id',RPR_LAUDUS_KEYS.invoiceId)
          .eq('purchase_order_external_id',RPR_LAUDUS_KEYS.orderId).eq('resolution_status','exact_purchase_order'),
        constancia(context,'servicio'),
      ]);
      if(rprLaudusTrace(invoice,origins).state!=='linked'){
        return result('No pude verificar el vínculo exacto entre la factura de RPR y la OC. No confirmo recepción, conformidad ni pago.');
      }
      return result(renderPilotRead('rpr',signal),assistantPilotSources('rpr',true),
        signal==='unavailable'?['read_rpr_origin']:['read_rpr_origin','read_pilot_handoff']);
    }catch{
      return result('No pude verificar el respaldo actual de la factura de RPR en esta consulta.');
    }
  }
  if(intent.kind!=='voucher'||!intent.folio) return result('Indica un solo folio exacto, por ejemplo: «Revisar vale VC-…».');
  try {
    const access=await voucherContext(request);
    if(!access.ok || access.context.organizationId!==context.organizationId || access.context.userId!==context.userId){
      return result('No se pudo comprobar tu acceso vigente a los vales de Bodega.');
    }
    const org=context.organizationId,db=context.supabase;
    let q=db.from('warehouse_consumption_vouchers')
      .select('id,folio:folio::text,status,warehouse_id,work_order_id,reason,decision_reason,warehouse_consumption_voucher_lines(id,canonical_product_id,delivered_exact:delivered::text),warehouse:warehouses!inner(code)')
      .eq('organization_id',org).eq('warehouse.organization_id',org).eq('warehouse.code','002').eq('folio',intent.folio);
    if(!access.access.can_approve&&!access.access.can_deliver)q=q.eq('requested_by',context.userId);
    const candidates=await q.order('id').limit(2);
    if(candidates.error||!candidates.data)return result('No se pudo verificar el vale de Bodega Central. No significa que no exista.');
    if(candidates.data.length!==1)return result(candidates.data.length?'El folio es ambiguo. No seleccioné un vale.':'No encontré ese folio de Bodega Central para tu cuenta.');
    const v=candidates.data[0];
    if(parseVoucherFolio(v.folio)!==intent.folio)return result('El folio devuelto no coincide con el solicitado.');
    if([v.reason,v.decision_reason].some(value=>typeof value==='string'&&training.test(value))) {
      return result('Ese vale está rotulado como prueba. No acredita operación real ni una salida de stock.');
    }
    const [ot,movements]=await Promise.all([
      v.work_order_id?db.from('maintenance_work_orders').select('status')
        .eq('organization_id',org).eq('id',v.work_order_id).maybeSingle():Promise.resolve(null),
      access.access.can_approve||access.access.can_deliver?readVoucherMovementEvidence(db,org,{
        id:v.id,warehouseId:v.warehouse_id,workOrderId:v.work_order_id,
        lines:(v.warehouse_consumption_voucher_lines||[]).map(line=>({
          id:line.id,productId:line.canonical_product_id,delivered:line.delivered_exact??null,
        })),
      }):Promise.resolve(null),
    ]);
    return result(renderPilotRead('voucher','unavailable',{
      status:v.status,historical:ot?.data?.status?historicalStates.has(ot.data.status):null,
      movement:movements&&!movements.some(line=>line.state==='unavailable')?movements.filter(line=>line.state==='recorded').length:null,
    }),assistantPilotSources('voucher',true,intent.folio),['read_exact_voucher']);
  }catch{
    return result('No se pudo verificar el vale y sus respaldos con el acceso disponible.');
  }
}

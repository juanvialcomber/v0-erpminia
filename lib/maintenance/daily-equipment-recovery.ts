import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { activeRecoveryOrders, deriveRecoveryOrders } from './equipment-recovery';
import type { RecoveryOrder } from './equipment-recovery';

type OrderRow=Parameters<typeof deriveRecoveryOrders>[0][number]&{organization_id:string;canonical_asset_id:string;workshop_site:string|null;title:string|null;description:string|null};
type SupplyRow=NonNullable<Parameters<typeof deriveRecoveryOrders>[1]['data']>[number]&{organization_id:string;canonical_asset_id:string};
type PartRow=NonNullable<Parameters<typeof deriveRecoveryOrders>[2]['data']>[number]&{organization_id:string};
export type DailyRecoveryOrder=Pick<RecoveryOrder,'id'|'number'|'status'|'materials'|'shortageLines'|'reservedLines'|'openSupplyNeeds'|'openRequests'|'pendingOrders'|'nextAction'|'owner'>;
export type DailyEquipmentRecovery={state:'available'|'unavailable'|'restricted';orders:DailyRecoveryOrder[]};
const unavailable={data:null,count:null,error:'unavailable'};
const demo=(row:OrderRow)=>/(^|\s)(demo|uat)(\s|$)/.test(`${row.title||''} ${row.description||''}`.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());

// The caller supplies only identities already authorized by the daily-report scope.
// Read once per batch, then reuse Equipo 360's existing recovery rules.
export async function loadDailyEquipmentRecovery(context:OrganizationSuccessContext,assetIds:string[],site:string|null):Promise<Record<string,DailyEquipmentRecovery>>{
  const ids=[...new Set(assetIds)].slice(0,60);
  const empty=(state:DailyEquipmentRecovery['state'])=>Object.fromEntries(ids.map(id=>[id,{state,orders:[]}])) as Record<string,DailyEquipmentRecovery>;
  if(!ids.length)return {};
  // Technicians use their assigned-work workflow, not organization-wide OT detail.
  if(!context.role||context.role==='tecnico')return empty('restricted');
  const org=context.organizationId;
  const scopedIds=new Set(ids);
  try{
    let query=context.supabase.from('maintenance_work_orders')
      .select('id,organization_id,canonical_asset_id,workshop_site,title,description,work_order_number,status,priority,assigned_to_name,materials_required,materials_reviewed_at,updated_at',{count:'exact'})
      .eq('organization_id',org).in('canonical_asset_id',ids).not('created_by','is',null);
    // Strict subset of the existing workshop policy: no unclassified orders are disclosed.
    if(site)query=query.eq('workshop_site',site);
    const result=await query.order('id').limit(500).abortSignal(AbortSignal.timeout(3000)).overrideTypes<OrderRow[],{merge:false}>();
    const active=activeRecoveryOrders(result);
    if(active===null||!result.data||result.data.some(row=>row.organization_id!==org||!scopedIds.has(row.canonical_asset_id)||(site&&row.workshop_site!==site)))return empty('unavailable');
    const activeIds=new Set(active.map(row=>row.id));
    const orders=result.data.filter(row=>activeIds.has(row.id)&&!demo(row));
    const orderAsset=new Map(orders.map(row=>[row.id,row.canonical_asset_id]));
    const orderIds=[...orderAsset.keys()];
    const output=empty('available');
    if(!orderIds.length)return output;
    const [supplyRead,partRead]=await Promise.allSettled([
      context.supabase.from('work_order_supply_chain_v1')
        .select('organization_id,canonical_asset_id,work_order_id,work_order_status,material_requirement_count,material_shortage_count,open_supply_need_count,open_procurement_request_count,undelivered_order_count,part_line_count',{count:'exact'})
        .eq('organization_id',org).in('canonical_asset_id',ids).in('work_order_id',orderIds).order('work_order_id').limit(500).abortSignal(AbortSignal.timeout(3000)).overrideTypes<SupplyRow[],{merge:false}>(),
      context.supabase.from('work_order_parts')
        .select('organization_id,id,work_order_id,canonical_product_id,status,quantity_reserved,quantity_requested,quantity_installed,quantity_returned',{count:'exact'})
        .eq('organization_id',org).in('work_order_id',orderIds).order('id').limit(1000).abortSignal(AbortSignal.timeout(3000)).overrideTypes<PartRow[],{merge:false}>(),
    ]);
    const supplies=supplyRead.status==='fulfilled'&&supplyRead.value.data?.every(row=>row.organization_id===org&&orderAsset.get(row.work_order_id)===row.canonical_asset_id)?supplyRead.value:unavailable;
    const parts=partRead.status==='fulfilled'&&partRead.value.data?.every(row=>row.organization_id===org&&orderAsset.has(row.work_order_id))?partRead.value:unavailable;
    for(const order of deriveRecoveryOrders(orders,supplies,parts)){
      const assetId=orderAsset.get(order.id);
      if(!assetId)continue;
      // Only the operational fields needed for the summary; no person or source text.
      output[assetId].orders.push({id:order.id,number:order.number,status:order.status,materials:order.materials,
        shortageLines:order.shortageLines,reservedLines:order.reservedLines,openSupplyNeeds:order.openSupplyNeeds,
        openRequests:order.openRequests,pendingOrders:order.pendingOrders,nextAction:order.nextAction,owner:order.owner});
    }
    return output;
  }catch{return empty('unavailable');}
}

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { stockOpeningEvidence } from '@/lib/bodega/stock-opening-evidence.mjs';
import { projectKardexRows,latestCount } from '@/lib/bodega/warehouse-kardex.mjs';
import { stockSearchPattern } from '@/lib/bodega/stock-search-pattern.mjs';
import { classifyLocationEvidence,warehouseRegistry,negativeStockEvidence } from '@/lib/bodega/location-evidence.mjs';
import type { LegacyMaterial,MaterialLink,MaterialPosition,MaterialWarehouse,PhysicalObservation,NegativeProduct,NegativeMovement } from '@/lib/bodega/location-evidence.mjs';

const PAGE_SIZE=25;
const MAX_RELATED_ROWS=1000;
const headers={'Cache-Control':'private, no-store'};

function complete<T>(result:{data:T[]|null;count:number|null;error:unknown}):T[] {
  if (result.error || !Array.isArray(result.data) || result.count===null || result.count!==result.data.length || result.count>MAX_RELATED_ROWS) {
    throw new Error('Incomplete warehouse evidence');
  }
  return result.data;
}

type OrgContext=Extract<Awaited<ReturnType<typeof getOrganizationContext>>,{ok:true}>;
async function stockOpeningReview(context:OrgContext){
  const org=context.organizationId;
  const counts=()=>context.supabase.from('warehouse_stock').select('id',{count:'exact',head:true}).eq('organization_id',org);
  const [total,withoutWarehouse,withoutBin,withoutCountDate,unassignedZero,positives]=await Promise.all([
    counts(),counts().is('warehouse_id',null),counts().is('bin_id',null),
    counts().is('last_counted_date',null),counts().is('warehouse_id',null).eq('quantity_on_hand',0),
    context.supabase.from('warehouse_stock').select('id,part_code,part_name,quantity_on_hand,updated_at',{count:'exact'})
      .eq('organization_id',org).is('warehouse_id',null).gt('quantity_on_hand',0).order('id').limit(PAGE_SIZE),
  ]);
  const results=[total,withoutWarehouse,withoutBin,withoutCountDate,unassignedZero,positives];
  if(results.some(r=>r.error||r.count===null)||!Array.isArray(positives.data))throw new Error('Incomplete stock opening evidence');
  return stockOpeningEvidence({total:total.count!,withoutWarehouse:withoutWarehouse.count!,withoutBin:withoutBin.count!,
    withoutCountDate:withoutCountDate.count!,unassignedZero:unassignedZero.count!,unassignedPositive:positives.count!},positives.data,PAGE_SIZE);
}
async function warehouseReview(context:OrgContext) {
  const org=context.organizationId;
  const [authority,laudus,motil,negative]=await Promise.all([
    context.supabase.from('bodega_stock_source_authority_service_v1').select('authority_state,latest_laudus_stock_date,latest_laudus_stock_sync').eq('organization_id',org).maybeSingle(),
    context.supabase.from('laudus_warehouses_service_v1').select('external_id,name',{count:'exact'}).eq('organization_id',org),
    context.supabase.from('warehouses').select('id,code,name,status',{count:'exact'}).eq('organization_id',org),
    context.supabase.schema('integration').from('laudus_product_stock').select('product_external_id,warehouse_external_id,lot,stock,source_date_to',{count:'exact'}).eq('organization_id',org).lt('stock',0),
  ]);
  if(authority.error)throw authority.error;
  const registry=warehouseRegistry(complete<{external_id:string;name:string|null}>(laudus),complete<MaterialWarehouse>(motil));
  const negatives=complete<MaterialPosition>(negative);
  const ids=[...new Set(negatives.map(row=>row.product_external_id))];
  let products:NegativeProduct[]=[];
  let positions:MaterialPosition[]=[];
  let movements:NegativeMovement[]=[];
  if(ids.length) {
    const [productResult,stockResult,kardexResult]=await Promise.all([
      context.supabase.schema('integration').from('laudus_products').select('external_id,canonical_product_id,sku,description,unit_of_measure,inventory_eligibility,reconciliation_status',{count:'exact'}).eq('organization_id',org).in('external_id',ids),
      context.supabase.schema('integration').from('laudus_product_stock').select('product_external_id,warehouse_external_id,lot,stock,source_date_to',{count:'exact'}).eq('organization_id',org).in('product_external_id',ids),
      context.supabase.from('laudus_product_kardex_latest_service_v1').select('product_external_id,movement_date,description,quantity,resulting_stock,synced_at',{count:'exact'}).eq('organization_id',org).in('product_external_id',ids),
    ]);
    products=complete<NegativeProduct>(productResult);positions=complete<MaterialPosition>(stockResult);movements=complete<NegativeMovement>(kardexResult);
  }
  return NextResponse.json({registry,negatives:negativeStockEvidence(negatives,products,movements,registry,positions),source:authority.data||null,readOnly:true},{headers});
}
async function warehouseKardex(context:OrgContext,request:NextRequest) {
  const org=context.organizationId;
  const productId=request.nextUrl.searchParams.get('product')||'';
  const warehouse=request.nextUrl.searchParams.get('warehouse')||'';
  const filter=request.nextUrl.searchParams.get('filter')||warehouse;
  const page=Number(request.nextUrl.searchParams.get('page')||'1');
  if(!/^[0-9]{1,18}$/.test(productId)||!/^\d{3}$/.test(warehouse)||
    (filter!==warehouse&&filter!=='all')||!Number.isInteger(page)||page<1||page>1000)
    return NextResponse.json({error:'Filtro Kardex no válido.'},{status:400,headers});
  // A current reported negative is necessary to read its reconciliation detail.
  const [negative,product,mapped]=await Promise.all([
    context.supabase.schema('integration').from('laudus_product_stock').select('product_external_id',{count:'exact',head:true})
      .eq('organization_id',org).eq('product_external_id',productId).eq('warehouse_external_id',warehouse).lt('stock',0),
    context.supabase.schema('integration').from('laudus_products').select('canonical_product_id,inventory_eligibility,reconciliation_status')
      .eq('organization_id',org).eq('external_id',productId).maybeSingle(),
    context.supabase.from('warehouses').select('id').eq('organization_id',org).eq('code',warehouse).eq('status','active').maybeSingle(),
  ]);
  if(negative.error||negative.count===null||product.error||mapped.error)throw new Error('Unverified Kardex scope');
  if(negative.count===0||!product.data||product.data.inventory_eligibility!=='eligible'||
     product.data.reconciliation_status!=='matched'||!product.data.canonical_product_id)
    return NextResponse.json({error:'Posición operativa no verificada.'},{status:404,headers});
  let query=context.supabase.schema('integration').from('laudus_product_kardex')
    .select('movement_external_id,movement_date,movement_type,description,quantity,resulting_stock,synced_at,warehouse_code:source_payload->>warehouseId',{count:'exact'})
    .eq('organization_id',org).eq('product_external_id',productId);
  if(filter!=='all')query=query.eq('source_payload->>warehouseId',warehouse);
  const result=await query.order('movement_date',{ascending:false,nullsFirst:false}).order('movement_external_id',{ascending:false})
    .order('id',{ascending:false}).range((page-1)*PAGE_SIZE,page*PAGE_SIZE-1);
  if(result.error||result.count===null||!Array.isArray(result.data)||
     result.data.length!==Math.max(0,Math.min(PAGE_SIZE,result.count-(page-1)*PAGE_SIZE)))throw new Error('Incomplete Kardex page');
  let physical=null,queue=null,countStatus='warehouse_unmapped';
  if(mapped.data?.id) {
    const canonicalId=product.data.canonical_product_id;
    const [verified,queued]=await Promise.all([
      context.supabase.from('bodega_stock_physical_verifications').select('counted_quantity,verified_at')
        .eq('organization_id',org).eq('canonical_product_id',canonicalId).eq('product_external_id',productId)
        .eq('warehouse_id',mapped.data.id).order('verified_at',{ascending:false}).limit(2),
      context.supabase.from('bodega_motil_stock_count_queue_v1').select('counted_quantity,counted_at,decision')
        .eq('organization_id',org).eq('canonical_product_id',canonicalId).eq('warehouse_id',mapped.data.id)
        .order('counted_at',{ascending:false}).limit(2),
    ]);
    if(verified.error||queued.error||!Array.isArray(verified.data)||!Array.isArray(queued.data))throw new Error('Unverified physical evidence');
    physical=latestCount(verified.data,'verified_at');queue=latestCount(queued.data,'counted_at');
    countStatus=(verified.data.length&&!physical)||(queued.data.length&&!queue)?'review':physical||queue?'recorded':'pending';
  }
  return NextResponse.json({warehouse,filter,page,pageSize:PAGE_SIZE,total:result.count,
    movements:projectKardexRows(result.data,filter),physical,queue,countStatus,readOnly:true},{headers});
}
export async function GET(request:NextRequest) {
  const access=await requireModuleAccess(request,MODULE_KEYS.BODEGA_INVENTARIO);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  if (access.organizationId !== context.organizationId || access.user.id !== context.userId) return NextResponse.json({error:'Organización no verificada.'},{status:403,headers});
  if(request.nextUrl.searchParams.get('mode')==='opening') {
    try{return NextResponse.json(await stockOpeningReview(context),{headers});}catch{return NextResponse.json({error:'No se pudo verificar el estado de apertura de stock MOTIL.'},{status:503,headers});}
  }
  if(request.nextUrl.searchParams.get('mode')==='kardex') {
    try{return await warehouseKardex(context,request);}catch{return NextResponse.json({error:'No se pudo verificar el Kardex y el conteo por bodega.'},{status:503,headers});}
  }
  if(request.nextUrl.searchParams.get('mode')==='warehouses') {
    try{return await warehouseReview(context);}catch{return NextResponse.json({error:'No se pudo verificar el registro de bodegas y las posiciones negativas.'},{status:503,headers});}
  }
  const scope=request.nextUrl.searchParams.get('scope')||'positive';
  const q=(request.nextUrl.searchParams.get('q')||'').trim().slice(0,80);
  const search=q?stockSearchPattern(q):null;
  const page=Number(request.nextUrl.searchParams.get('page')||'1');
  if (!['positive','all','zero','unknown'].includes(scope) || !Number.isInteger(page) || page<1 || page>1000 || (q&&!search)) return NextResponse.json({error:'Filtro no válido.'},{status:400,headers});

  try {
    const org=context.organizationId;
    const legacyFilter=()=>context.supabase.from('canonical_inventory_current').select('id,sku,name,quantity,snapshot_date',{count:'exact'})
      .eq('organization_id',org).eq('is_active',true).or('warehouse_code.is.null,warehouse_code.eq.');
    const countQuery=(mode:string)=> {
      let query=context.supabase.from('canonical_inventory_current').select('id',{head:true,count:'exact'})
        .eq('organization_id',org).eq('is_active',true).or('warehouse_code.is.null,warehouse_code.eq.');
      if(mode==='positive')query=query.gt('quantity',0);
      if(mode==='zero')query=query.eq('quantity',0);
      return query;
    };
    const [all,positive,zero,source]=await Promise.all([countQuery('all'),countQuery('positive'),countQuery('zero'),
      context.supabase.from('bodega_stock_source_authority_service_v1').select('authority_state,latest_laudus_stock_date,latest_laudus_stock_sync')
        .eq('organization_id',org).maybeSingle()]);
    if (source.error || [all,positive,zero].some(r=>r.error||r.count===null)) throw new Error('Incomplete stock summary');
    const summary={missingWarehouse:all.count!,legacyPositive:positive.count!,legacyZero:zero.count!,legacyOther:all.count!-positive.count!-zero.count!};
    if(summary.legacyOther<0)throw new Error('Invalid source counts');
    let query=legacyFilter();
    if(scope==='positive')query=query.gt('quantity',0);
    if(scope==='zero')query=query.eq('quantity',0);
    if(scope==='unknown')query=query.or('quantity.is.null,quantity.lt.0');
    if(search)query=query.or('sku.ilike.%'+search+'%,name.ilike.%'+search+'%');
    const result=await query.order('sku',{ascending:true}).order('id',{ascending:true}).range((page-1)*PAGE_SIZE,page*PAGE_SIZE-1);
    if(result.error||result.count===null||!Array.isArray(result.data)||result.data.length!==Math.max(0,Math.min(PAGE_SIZE,result.count-(page-1)*PAGE_SIZE)))throw new Error('Incomplete legacy page');
    const legacyRows:LegacyMaterial[]=result.data;
    const ids=legacyRows.map(r=>r.id);
    let links:MaterialLink[]=[];
    let positions:MaterialPosition[]=[];
    let warehouses:MaterialWarehouse[]=[];
    let counts:PhysicalObservation[]=[];
    if(ids.length && source.data?.authority_state==='laudus_primary') {
      // Only matched organization-scoped inventory identities; raw payloads are never exposed.
      const linked=await context.supabase.from('laudus_inventory_reconciliation_service_v1')
        .select('canonical_product_id,product_external_id,product_reconciliation_status,inventory_eligibility,unit_of_measure,laudus_stock,stock_position_count,source_date_to',{count:'exact'})
        .eq('organization_id',org).in('canonical_product_id',ids);
      links=complete<MaterialLink>(linked);
      const externalIds=[...new Set(links.filter(l=>l.product_external_id&&l.product_reconciliation_status==='matched'&&l.inventory_eligibility==='eligible').map(l=>l.product_external_id!))];
      if(externalIds.length) {
        // Cross-check ownership globally within the organization, not just the visible page.
        const ownership=await context.supabase.from('laudus_inventory_reconciliation_service_v1')
          .select('canonical_product_id,product_external_id,product_reconciliation_status,inventory_eligibility,unit_of_measure,laudus_stock,stock_position_count,source_date_to',{count:'exact'})
          .eq('organization_id',org).in('product_external_id',externalIds);
        const owners=complete<MaterialLink>(ownership);
        // Preserve duplicate/error evidence while avoiding the same rows fetched twice.
        links=[...links.filter(l=>!externalIds.includes(l.product_external_id||'')),...owners];
        const [stock,warehouseRows,physical]=await Promise.all([
          context.supabase.schema('integration').from('laudus_product_stock')
            .select('product_external_id,warehouse_external_id,lot,stock,source_date_to',{count:'exact'})
            .eq('organization_id',org).in('product_external_id',externalIds),
          context.supabase.from('warehouses').select('id,code,name,status',{count:'exact'}).eq('organization_id',org),
          context.supabase.from('bodega_motil_stock_count_queue_v1')
            .select('canonical_product_id,warehouse_id,counted_quantity,counted_at,decision',{count:'exact'})
            .eq('organization_id',org).in('canonical_product_id',ids),
        ]);
        positions=complete<MaterialPosition>(stock);warehouses=complete<MaterialWarehouse>(warehouseRows);counts=complete<PhysicalObservation>(physical);
      }
    }
    return NextResponse.json({summary,source:source.data||null,rows:classifyLocationEvidence(legacyRows,links,positions,warehouses,counts,source.data||null),
      page,pageSize:PAGE_SIZE,total:result.count,readOnly:true},{headers});
  } catch {
    return NextResponse.json({error:'No se pudo verificar la evidencia completa de ubicaciones. No se muestran resultados parciales.'},{status:503,headers});
  }
}

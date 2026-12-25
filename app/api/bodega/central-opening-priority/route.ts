export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {countReceiptState} from '@/lib/bodega/central-opening-receipts.mjs';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';

const headers={'Cache-Control':'private, no-store'};
const CAP=1000;
const families=['epp','repuesto','sondaje','filtro'] as const;

export async function GET(request:NextRequest){
 const access=await requireModuleAccess(request,MODULE_KEYS.BODEGA_INVENTARIO);
 if(!access.authorized)return access.response;
 const context=await getOrganizationContext(request);
 if(!context.ok)return context.response;
 if(access.organizationId!==context.organizationId||access.user.id!==context.userId)
  return NextResponse.json({error:'Organización no verificada.'},{status:403,headers});
 try {
  const org=context.organizationId;
  const warehouse=await context.supabase.from('bodega_central_stock_canonicalization_summary_v1')
   .select('warehouse_id,authority_state,source_cutoff').eq('organization_id',org).maybeSingle();
  if(warehouse.error||!warehouse.data?.warehouse_id)throw new Error('Unverified Central warehouse');
  const warehouseId=warehouse.data.warehouse_id;
  const [items,assignments]=await Promise.all([
   context.supabase.from('bodega_central_opening_priority_service_v1')
    .select('canonical_product_id,sku,description,unit_of_measure,source_quantity,catalog_minimum,family,source_cutoff,source_synced_at',{count:'exact'})
    .eq('organization_id',org).eq('warehouse_id',warehouseId).order('family').order('sku').order('canonical_product_id').range(0,CAP-1),
   context.supabase.from('bodega_stock_verifier_assignments').select('profile_id,expires_at',{count:'exact'})
    .eq('organization_id',org).eq('warehouse_id',warehouseId).eq('is_active',true),
  ]);
  if(items.error||items.count===null||!Array.isArray(items.data)||items.data.length!==items.count||items.count>CAP||
   new Set(items.data.map(r=>r.canonical_product_id)).size!==items.data.length||
   assignments.error||assignments.count===null||!Array.isArray(assignments.data)||assignments.data.length!==assignments.count)
   throw new Error('Incomplete priority evidence');
  // Fetch the small receipt set independently; avoid repeatedly joining the
  // underlying ERP snapshot to the count-queue view.
  const itemIds=items.data.map(r=>r.canonical_product_id);
  const receiptRows:Array<{canonical_product_id:string;counted_quantity:number|string|null;counted_at:string|null;decision:string|null;has_reference:boolean;has_photo:boolean;same_timestamp:number|string}>=[];
  for(let start=0;start<itemIds.length;start+=50){
   const batch=itemIds.slice(start,start+50);
   const receipt=await context.supabase.from('bodega_central_opening_receipts_service_v1')
    .select('canonical_product_id,counted_quantity,counted_at,decision,has_reference,has_photo,same_timestamp',{count:'exact'})
    .eq('organization_id',org).eq('warehouse_id',warehouseId).in('canonical_product_id',batch);
   if(receipt.error||receipt.count===null||!Array.isArray(receipt.data)||receipt.count!==receipt.data.length||
      new Set(receipt.data.map(r=>r.canonical_product_id)).size!==receipt.data.length)throw new Error('Incomplete count evidence');
   receiptRows.push(...receipt.data);
  }
  const byReceipt=new Map(receiptRows.map(r=>[r.canonical_product_id,r]));
  const rows=items.data.map(row=>{
   const receipt=byReceipt.get(row.canonical_product_id);
   return {...row,counted_quantity:receipt?.counted_quantity??null,counted_at:receipt?.counted_at??null,
    decision:receipt?.decision??null,has_reference:receipt?.has_reference===true,has_photo:receipt?.has_photo===true,
    count_state:countReceiptState(row,receipt)};
  });
  const current=assignments.data.filter(a=>a.expires_at===null||Date.parse(a.expires_at)>Date.now());
  const ids=[...new Set(current.map(a=>a.profile_id))];
  const people=ids.length?await context.supabase.from('profiles').select('id,full_name,status',{count:'exact'})
   .eq('organization_id',org).in('id',ids):{data:[],count:0,error:null};
  if(people.error||people.count===null||!Array.isArray(people.data)||people.data.length!==people.count)throw new Error('Incomplete assignment evidence');
  const byId=new Map(people.data.filter(p=>p.status==='active').map(p=>[p.id,p.full_name]));
  const responsible=current.filter(a=>byId.has(a.profile_id)).map(a=>({name:byId.get(a.profile_id),expiresAt:a.expires_at}));
  const counts:Record<string,number>=Object.fromEntries(families.map(f=>[f,items.data!.filter(r=>r.family===f).length]));
  if(Object.values(counts).reduce((sum,n)=>sum+n,0)!==items.count)throw new Error('Unexpected priority family');
  return NextResponse.json({warehouseCode:'002',sourceCutoff:warehouse.data.source_cutoff,authorityState:warehouse.data.authority_state,
   total:items.count,counts,rows,responsible,readOnly:true,stockChanged:false},{headers});
 } catch{
  return NextResponse.json({error:'No se pudo verificar la tanda completa de conteo.'},{status:503,headers});
 }
}

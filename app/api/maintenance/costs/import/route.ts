export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { loadXlsxModule } from '@/lib/xlsx';
import { inspectHistoricalCostRows, parseHistoricalCostCsv } from '@/lib/maintenance/historical-cost-import-review.mjs';

const MAX_FILE_BYTES=10*1024*1024;
const MAX_ROWS=1000;
export async function POST(request: NextRequest) {
  // Historical reconciliation is a management operation even when preview-only.
  const access=await requireModuleAccess(request,MODULE_KEYS.MANT_GERENCIAL,true);
  if (!access.authorized) return access.response;
  const context=await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if(access.organizationId!==context.organizationId || access.user.id!==context.userId) return NextResponse.json({error:'No se pudo verificar la organización'},{status:403});
  const dryRun=new URL(request.url).searchParams.get('dryRun')==='1';
  if(!dryRun) return NextResponse.json({error:'Importación de costos de OT no habilitada: falta una fuente histórica aprobada. Solo está disponible la validación, sin modificar OT ni cierres.',code:'HISTORICAL_COST_DESTINATION_UNAVAILABLE',imported:0,updated:0},{status:503});
  try {
    if(!(request.headers.get('content-type')||'').includes('multipart/form-data')) return NextResponse.json({error:'Se requiere archivo CSV, XLS o XLSX'},{status:400});
    const formData=await request.formData(),file=formData.get('file');
    if(!(file instanceof File)||file.size>MAX_FILE_BYTES) return NextResponse.json({error:'Archivo inválido o excede 10 MB'},{status:400});
    let grid;
    if(file.name.toLowerCase().endsWith('.csv')) grid=parseHistoricalCostCsv(await file.text());
    else if(/\.xlsx?$/i.test(file.name)){
      const xlsx=await loadXlsxModule();const workbook=xlsx.read(Buffer.from(await file.arrayBuffer()),{type:'buffer',cellDates:true});const sheet=workbook.Sheets[workbook.SheetNames[0]];
      grid=sheet?xlsx.utils.sheet_to_json(sheet,{header:1,defval:'',raw:true}):[];
    }else return NextResponse.json({error:'Formato no soportado. Usa CSV, XLS o XLSX.'},{status:400});
    if(grid.length>MAX_ROWS+1)return NextResponse.json({error:'Máximo 1000 filas por validación'},{status:400});
    const rows=inspectHistoricalCostRows(grid);
    if(!rows.length)return NextResponse.json({error:'No se encontraron órdenes válidas en el archivo',imported:0,updated:0},{status:400});
    const ids=Array.from(new Set<string>(rows.map((row:{work_order_number:string})=>row.work_order_number).filter(Boolean)));
    const matches=new Map<string,Array<{id:string;created_by:string|null;status:string}>>();
    for(let index=0;index<ids.length;index+=100){
      const chunk=ids.slice(index,index+100);
      const {data,error}=await context.supabase.from('maintenance_work_orders').select('id,work_order_number,created_by,status').eq('organization_id',context.organizationId).in('work_order_number',chunk);
      if(error)throw error;
      for(const entry of data||[]){
        if(!chunk.includes(entry.work_order_number))throw Error('HISTORICAL_COST_SCOPE_MISMATCH');
        const bucket=matches.get(entry.work_order_number)||[];bucket.push(entry);matches.set(entry.work_order_number,bucket);
      }
    }
    const frequency=new Map<string,number>();
    rows.forEach((row:{work_order_number:string})=>frequency.set(row.work_order_number,(frequency.get(row.work_order_number)||0)+1));
    const preview=rows.map((row:{work_order_number:string;asset_code:string|null;valid:boolean})=>{
      const found=matches.get(row.work_order_number)||[];
      const reason=!row.valid?'invalid_values':(frequency.get(row.work_order_number)||0)>1?'duplicate_in_file':found.length>1?'ambiguous_order':!found.length?'not_found':found[0].created_by?'operational_protected':'historical_review';
      return {work_order_number:row.work_order_number,asset_code:row.asset_code,action:reason==='historical_review'?'historical_review':'skip',reason};
    });
    return NextResponse.json({success:true,message:'Validación sin escribir datos. Las órdenes operativas y sus cierres están protegidos.',updated_orders:0,inserted_history:0,updated_history:0,skipped:preview.filter((row:{action:string})=>row.action==='skip').length,historical_review:preview.filter((row:{action:string})=>row.action==='historical_review').length,total:rows.length,dry_run:true,import_available:false,preview:preview.slice(0,20)});
  }catch(error){
    console.error('[maintenance/costs/import]',error);
    return NextResponse.json({error:'No se pudo validar el archivo de costos'},{status:400});
  }
}


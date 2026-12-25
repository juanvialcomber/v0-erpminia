'use client';
import {useState,useId} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {StatePanel} from '@/components/ui/state-panel';
import type {CentralHistoricalEvidence} from '@/lib/bodega/central-opening-evidence.mjs';

const familyLabels:Record<string,string>={epp:'EPP',repuesto:'Repuestos',sondaje:'Sondaje',filtro:'Filtros'};
const versionLabels:Record<string,string>={'transfer-review-v1':'Lectura v1','transfer-review-v2':'Muestra v2','transfer-review-v1-recovery-chunked':'Recuperación','transfer-review-v2-selective-v1':'Lectura selectiva'};
const endpoint='/api/bodega/central-opening-evidence';
async function fetcher(url:string):Promise<CentralHistoricalEvidence>{
 const response=await fetch(url,{credentials:'include',cache:'no-store'});
 if(!response.ok)throw Error('Cruce no verificado');
 const data=await response.json() as CentralHistoricalEvidence;
 if(data.readOnly!==true||data.stockChanged!==false||data.approvedMovementCount!==0||
  !Number.isInteger(data.total)||data.linked+data.unlinked!==data.total||!Array.isArray(data.families)||!Array.isArray(data.materials)||
  (data.canInspect?data.materials.length!==data.total:data.materials.length!==0))throw Error('Cruce incompleto');
 return data;
}
export function CentralOpeningEvidence(){
 const [open,setOpen]=useState(false),[filter,setFilter]=useState('linked'),[family,setFamily]=useState('all'),[page,setPage]=useState(1);
 const listId=useId();
 const {data,error,isLoading,isValidating,mutate}=useSWR<CentralHistoricalEvidence>(open?endpoint:null,fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
 const filtered=(data?.materials??[]).filter(r=>(family==='all'||r.family===family)&&(filter==='all'||(filter==='linked'?r.sourceDocumentCount>0:r.sourceDocumentCount===0)));
 const pageSize=8,maxPage=Math.max(1,Math.ceil(filtered.length/pageSize)),currentPage=Math.min(page,maxPage);
 return <div className="min-w-0 rounded-md border bg-background p-3 sm:p-4">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <div><h3 className="font-semibold">Respaldo documental de Central</h3><p className="text-xs text-muted-foreground">Cruza los SKU exactos de esta tanda con los recibos históricos ya guardados.</p></div>
   <Button type="button" variant="outline" aria-controls={listId} aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Ocultar cruce':'Consultar cruce'}</Button>
  </div>
  <div id={listId} hidden={!open} className="mt-3 space-y-3">
   {error?<StatePanel tone="error" title="No se pudo verificar el cruce" description="No se presentan cifras parciales ni se presume ausencia de respaldo." actions={<Button variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}/>:isLoading||!data?<StatePanel tone="loading" title="Consultando recibos existentes"/>:<>
    <div className="grid grid-cols-2 gap-2">
     <div className="rounded border p-3"><p className="text-2xl font-semibold tabular-nums">{data.linked}/{data.total}</p><p className="text-sm">Con vínculo documental</p></div>
     <div className="rounded border p-3"><p className="text-2xl font-semibold tabular-nums">{data.unlinked}</p><p className="text-sm">Sin vínculo confirmado</p></div>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{data.families.map(f=><p key={f.family} className="text-xs"><strong>{f.linked}/{f.total}</strong> {familyLabels[f.family]||f.family}</p>)}</div>
    <p className="text-xs text-muted-foreground">{data.coverage.readable}/{data.coverage.originals} originales distintos con recibo legible · {data.coverage.withCandidateRows} con candidatos · {data.coverage.failedReceipts} lecturas fallidas conservadas por versión · {data.coverage.pendingReceipts} lecturas pendientes.</p>
    {data.coverage.selective?<p className="text-xs text-muted-foreground">Lectura selectiva: {data.coverage.selective.reviewRequired}/{data.coverage.selective.admitted} recibos · {data.coverage.selective.pending} pendientes · {data.coverage.selective.failed} fallidos · {data.coverage.selective.groups} grupos / {data.coverage.selective.observations} observaciones. Sin duplicar originales.</p>:null}
    <p className="rounded border border-amber-500/30 p-2 text-xs">Un vínculo no acredita un traslado: fecha, folio, origen, destino y unidad requieren verificación contra el original. Hay lecturas acotadas; “sin vínculo” no significa ausencia de respaldo o stock. No se suman cantidades ni se aprueban movimientos.</p>
    <div className="flex flex-wrap gap-2"><Button asChild size="sm" variant="outline"><Link href="/dashboard/bodega/traslados-historicos" prefetch={false}>Abrir bandeja de respaldos</Link></Button><Button size="sm" variant="ghost" disabled={isValidating} onClick={()=>void mutate()}>Actualizar cruce</Button></div>
    {data.canInspect?<div className="space-y-3 border-t pt-3">
     <div className="flex flex-wrap gap-2"><label className="text-xs">Evidencia<select className="ml-1 rounded border bg-background p-2 text-sm" value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}}><option value="linked">Con vínculo</option><option value="unlinked">Sin vínculo confirmado</option><option value="all">Todos</option></select></label><label className="text-xs">Familia<select className="ml-1 rounded border bg-background p-2 text-sm" value={family} onChange={e=>{setFamily(e.target.value);setPage(1);}}><option value="all">Todas</option>{data.families.map(f=><option key={f.family} value={f.family}>{familyLabels[f.family]||f.family}</option>)}</select></label></div>
     <p className="text-xs text-muted-foreground">{filtered.length} materiales · página {currentPage} de {maxPage}</p>
     <div className="divide-y rounded border">{filtered.slice((currentPage-1)*pageSize,currentPage*pageSize).map(row=><article key={row.canonical_product_id} className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="text-xs text-muted-foreground">{row.sku} · {familyLabels[row.family]||row.family}</p><p className="break-words font-medium">{row.description||'Sin descripción'}</p></div><Badge variant="outline">{row.sourceDocumentCount} originales distintos</Badge></div>
      {row.sources.length?<details><summary className="cursor-pointer text-xs font-medium">Ver respaldos y versiones de lectura</summary><ul className="mt-2 list-disc space-y-1 pl-4 text-xs">{row.sources.map((source,index)=><li key={source.receiptIds.join(':')+index} className="break-all">{source.name} · {source.versions.map(version=>versionLabels[version]||'Lectura').join(' / ')}</li>)}</ul></details>:<p className="text-xs text-muted-foreground">Sin vínculo confirmado en los recibos leídos; requiere respaldo y conteo físico.</p>}
      <Button asChild size="sm" variant="outline"><Link href={'/dashboard/bodega/conteo-motil?productId='+encodeURIComponent(row.canonical_product_id)} prefetch={false}>Ver conteo físico</Link></Button>
     </article>)}{!filtered.length?<p className="p-3 text-xs text-muted-foreground">No hay materiales para este filtro.</p>:null}</div>
     <div className="flex justify-end gap-2"><Button size="sm" variant="outline" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>Anterior</Button><Button size="sm" variant="outline" disabled={currentPage>=maxPage} onClick={()=>setPage(currentPage+1)}>Siguiente</Button></div>
    </div>:<p className="text-xs text-muted-foreground">El detalle por material y por archivo se conserva para administradores autorizados.</p>}
   </>}
  </div>
 </div>;
}

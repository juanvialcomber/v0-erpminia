'use client';
import {useMemo,useState} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {WarehouseAccessBoundary} from '@/components/bodega/warehouse-workspace';
import {StatePanel} from '@/components/ui/state-panel';
import type {LocationRow,WarehouseRegistryRow,NegativeEvidenceRow} from '@/lib/bodega/location-evidence.mjs';

import type {StockOpeningEvidence} from '@/lib/bodega/stock-opening-evidence.mjs';
import type {WarehouseMovement,CountEvidence} from '@/lib/bodega/warehouse-kardex.mjs';

type Authority={authority_state:string;latest_laudus_stock_date:string|null;latest_laudus_stock_sync:string|null};
type Locations={summary:{missingWarehouse:number;legacyPositive:number;legacyZero:number;legacyOther:number};source:Authority|null;rows:LocationRow[];page:number;pageSize:number;total:number;readOnly:true};
type WarehouseReview={registry:WarehouseRegistryRow[];negatives:NegativeEvidenceRow[];source:Authority|null;readOnly:true};
type KardexDetail={warehouse:string;filter:string;page:number;pageSize:number;total:number;movements:WarehouseMovement[];physical:CountEvidence|null;queue:CountEvidence|null;countStatus:string;readOnly:true};
const nf=new Intl.NumberFormat('es-CL',{maximumFractionDigits:6});
const fmt=(value:number|null)=>value===null?'Sin dato':nf.format(value);
const label:Record<string,string>={single_warehouse:'Una bodega respaldada por Laudus',multiple_warehouses:'Varias bodegas: no asignar una sola',negative_position:'Saldo negativo: conciliar',quantity_conflict:'Las posiciones no cuadran',stale_cut:'Corte anterior: revisar',unmapped_warehouse:'Bodega sin correspondencia activa',no_positive:'Sin saldo positivo reportado',identity_review:'Identidad por conciliar',incomplete_positions:'Evidencia incompleta',no_positions:'Sin posiciones registradas',source_unavailable:'Fuente no vigente'};
const registryLabel:Record<string,string>={mapped:'Código coincide',motil_only:'Solo MOTIL',unmapped:'Solo Laudus · revisar',review:'Correspondencia por revisar'};
async function fetcher(url:string) {
 const response=await fetch(url,{credentials:'include',cache:'no-store'});
 if(!response.ok)throw new Error('No se pudo obtener la evidencia completa.');
 return response.json();
}

export default function WarehouseLocationsPage(){
 return <WarehouseAccessBoundary><main className="max-w-6xl space-y-5 pb-8">
  <header className="space-y-1"><Link href="/dashboard/bodega/conciliar" className="text-sm text-primary underline">Volver a conciliar diferencias</Link><h1 className="text-2xl font-semibold">Bodegas y saldos por ubicación</h1><p className="text-sm text-muted-foreground">Central (002) es una bodega, no el total de Laudus. Los negativos son evidencia de una diferencia: quedan bloqueados como referencia de disponibilidad y no se corrigen automáticamente.</p></header>
  <WarehouseExceptions/>
  <details className="rounded-lg border bg-card"><summary className="cursor-pointer p-4 font-medium">Ver estado de apertura y registros sin ubicación</summary><div className="border-t p-3"><StockOpeningReview/></div></details>
  <LocationWorklist/>
 </main></WarehouseAccessBoundary>;
}

function StockOpeningReview(){
 const {data,error,isLoading}=useSWR<StockOpeningEvidence>('/api/bodega/location-evidence?mode=opening',fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
 if(error)return <StatePanel tone="error" title="Apertura MOTIL no verificada" description="No se muestran ceros cuando falla una lectura."/>;
 if(isLoading||!data)return <StatePanel tone="loading" title="Verificando registros de apertura MOTIL"/>;
 const indicators=[['Registros de stock',data.total],['Sin bodega asignada',data.withoutWarehouse],['Sin ubicación física (bin)',data.withoutBin],['Sin fecha de conteo',data.withoutCountDate]] as const;
 return <section className="space-y-3 rounded-lg border bg-card p-4">
  <h2 className="text-lg font-semibold">Apertura de inventario MOTIL</h2>
  <p className="text-sm text-muted-foreground">Estos son registros del inventario interno, no unidades contadas ni saldos de Laudus. Una ficha sin bodega no se puede atribuir a Central (002) automáticamente.</p>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{indicators.map(([name,amount])=><div key={name} className="rounded border p-3"><p className="text-xs text-muted-foreground">{name}</p><p className="text-xl font-semibold tabular-nums">{fmt(amount)}</p></div>)}</div>
  <div className="rounded-md border p-3 space-y-2"><p className="font-medium">Registros sin bodega: {fmt(data.unassignedZero)} con saldo cero · {fmt(data.unassignedPositive)} con saldo positivo</p>
    <p className="text-xs text-muted-foreground">El saldo cero registrado no certifica que físicamente no haya existencias. Un saldo positivo sin bodega requiere ubicación y conteo antes de considerarlo disponibilidad operativa.</p>
    {data.positiveRows.map(r=><div key={r.id} className="flex flex-wrap justify-between gap-1 border-t pt-2 text-sm"><span>{r.sku||'Sin código'} · {r.name||'Sin descripción'}</span><span className="font-medium">{fmt(r.quantity)} · ubicación pendiente</span></div>)}
    {data.positiveRowsTruncated?<p className="text-xs text-muted-foreground">Primeros {fmt(data.positiveRows.length)} de {fmt(data.unassignedPositive)} registros positivos sin bodega.</p>:null}
  </div>
 </section>;
}

function WarehouseExceptions(){
 const [warehouse,setWarehouse]=useState('all');
 const {data,error,isLoading}=useSWR<WarehouseReview>('/api/bodega/location-evidence?mode=warehouses',fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
 const visible=(data?.negatives||[]).filter(r=>warehouse==='all'||r.warehouseCode===warehouse);
 if(error)return <StatePanel tone="error" title="Registro de bodegas no verificado" description="No se puede distinguir la ubicación sin evidencia completa."/>;
 if(isLoading||!data)return <StatePanel tone="loading" title="Revisando bodegas y posiciones negativas"/>;
 const eligible=data.negatives.filter(r=>r.eligibility==='eligible'&&r.identity==='matched');
 return <section className="space-y-3 rounded-lg border bg-card p-4">
  <div className="space-y-1"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Excepciones prioritarias</p><h2 className="text-xl font-semibold">Saldos negativos por bodega</h2><p className="text-sm text-muted-foreground">Revisa el movimiento y el conteo de cada posición. Corte Laudus: {data.source?.latest_laudus_stock_date||'Sin fecha'}.</p></div>
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
   <div className="rounded-md border p-3"><p className="text-2xl font-semibold tabular-nums">{eligible.length}</p><p className="text-xs font-medium">Posiciones elegibles</p></div>
   <div className="rounded-md border p-3"><p className="text-2xl font-semibold tabular-nums">{data.negatives.length-eligible.length}</p><p className="text-xs font-medium">Diagnóstico excluido</p></div>
   <div className="rounded-md border p-3"><p className="text-2xl font-semibold tabular-nums">{new Set(eligible.map(r=>r.warehouseCode)).size}</p><p className="text-xs font-medium">Bodegas afectadas</p></div>
  </div>
  <div className="flex flex-wrap gap-2" aria-label="Bodegas con excepciones"><button type="button" className="min-h-10 rounded border px-3 text-sm aria-pressed:bg-muted" aria-pressed={warehouse==='all'} onClick={()=>setWarehouse('all')}>Todas ({data.negatives.length})</button>{Array.from(new Set(data.negatives.map(r=>r.warehouseCode))).map(code=><button key={code} type="button" className="min-h-10 rounded border px-3 text-sm aria-pressed:bg-muted" aria-pressed={warehouse===code} onClick={()=>setWarehouse(code)}>{code} · {data.negatives.filter(r=>r.warehouseCode===code).length}</button>)}</div>
  <label className="flex flex-wrap items-center gap-3 text-sm"><span>Bodega</span><select value={warehouse} onChange={e=>setWarehouse(e.target.value)} className="rounded border bg-background px-3 py-2"><option value="all">Todas · sin compensar negativos</option>{data.registry.map(w=><option key={w.code} value={w.code}>{w.code} · {w.laudusName||w.motilName||'Sin nombre'}</option>)}</select></label>
  <p aria-live="polite" className="text-xs text-muted-foreground">{visible.length} posiciones en el filtro · no se compensan entre bodegas.</p>
  <div className="divide-y rounded-md border">
    {visible.map((r,i)=><article key={`${r.productExternalId}:${r.warehouseCode}:${r.lot??''}:${i}`} className="space-y-2 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="font-medium">{r.sku||'Sin código'} · {r.name||'Sin descripción'}</p><p className="text-xs text-muted-foreground">Bodega {r.warehouseCode} · {r.warehouseName||'Sin nombre'} · corte {r.sourceCutoff?.slice(0,10)||'Sin fecha'}</p></div><span className="rounded border border-destructive/40 px-2 py-1 text-sm font-semibold text-destructive">Bloqueado · {fmt(r.reportedStock)} {r.unit||''}</span></div>
      <details className="rounded-md border p-2"><summary className="cursor-pointer text-sm font-medium">Ver referencias y último movimiento</summary><p className="mt-2 text-xs text-muted-foreground">Posiciones Laudus por bodega: {r.warehouseBalances.map(w=>`${w.code}: ${fmt(w.stock)}`).join(' · ')||'No verificadas'} · total reportado {fmt(r.consolidatedStock)}. No es disponibilidad física.</p>
      <p className="text-xs text-muted-foreground">{r.latestMovement?`Último movimiento recuperado del producto: ${r.latestMovement.description||'Sin descripción'} · ${r.latestMovement.date?.slice(0,10)||'Sin fecha'} · cantidad ${fmt(r.latestMovement.quantity)}. No prueba el origen del saldo por bodega.`:'Sin Kardex recuperado; faltan movimientos de respaldo.'}</p></details>
      {r.eligibility!=='eligible'||r.identity!=='matched'?<p className="text-xs">Fuera del universo operativo elegible o identidad pendiente.</p>:r.productId?<><KardexDetailPanel key={r.productExternalId+':'+r.warehouseCode} product={r.productExternalId} warehouse={r.warehouseCode}/><Link href={'/dashboard/bodega/productos-360?productId='+encodeURIComponent(r.productId)} className="text-sm text-primary underline" prefetch={false}>Ver material y evidencia</Link></>:null}
    </article>)}
    {!visible.length?<p className="p-4 text-sm text-muted-foreground">No hay posiciones negativas reportadas para este código en la consulta. No confirma el inventario físico.</p>:null}
  </div>
  <details className="rounded-md border"><summary className="cursor-pointer p-3 text-sm font-medium">Maestro de bodegas · {data.registry.filter(w=>w.state==='mapped').length} coincidencias por código</summary><p className="px-3 pb-2 text-xs text-muted-foreground">Las bodegas sin correspondencia no se activan por inferencia.</p><div className="divide-y border-t">{data.registry.map(w=><div key={w.code} className="grid gap-1 p-3 sm:grid-cols-[90px_1fr_1fr_auto]"><span className="font-mono text-sm">{w.code}</span><span className="text-sm">{w.laudusName||'Sin bodega Laudus'}</span><span className="text-sm">{w.motilName||'Sin bodega MOTIL'}</span><span className="text-xs text-muted-foreground">{registryLabel[w.state]||'Revisar'}</span></div>)}</div></details>
 </section>;
}

function KardexDetailPanel({product,warehouse}:{product:string;warehouse:string}){
 const [open,setOpen]=useState(false),[filter,setFilter]=useState(warehouse),[page,setPage]=useState(1);
 const url=open?'/api/bodega/location-evidence?'+new URLSearchParams({mode:'kardex',product,warehouse,filter,page:String(page)}):null;
 const {data,error,isLoading}=useSWR<KardexDetail>(url,fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
 return <div className="rounded-md border p-2">
  <button type="button" onClick={()=>setOpen(v=>!v)} aria-expanded={open} className="text-sm font-medium text-primary underline">{open?'Ocultar':'Ver'} Kardex y conteo de bodega {warehouse}</button>
  {open?<div className="mt-3 space-y-3">
   <label className="flex flex-wrap items-center gap-2 text-xs">Movimiento de <select value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}} className="rounded border bg-background p-1"><option value={warehouse}>Bodega exacta {warehouse}</option><option value="all">Todas las bodegas del producto</option></select></label>
   {error?<StatePanel tone="error" title="Evidencia no verificada" description="No se interpreta un fallo de lectura como ausencia de conteo o Kardex."/>:isLoading||!data?<StatePanel tone="loading" title="Cargando historial y conteo"/>:<>
    <div className="rounded-md bg-muted/40 p-2 text-xs space-y-1">
     <p className="font-semibold">Conteo físico · bodega {warehouse}</p>
     {data.countStatus==='pending'?<p>Pendiente: no hay conteo físico registrado en esta bodega.</p>:data.countStatus==='warehouse_unmapped'?<p>Sin correspondencia activa de bodega. No se puede acreditar un conteo.</p>:data.countStatus==='review'?<p>Evidencia de conteo ambigua; requiere revisión.</p>:null}
     {data.physical?<p>Verificación física: {fmt(data.physical.quantity)} · {data.physical.date.slice(0,10)}. No certifica el saldo vigente ni modifica existencias.</p>:null}
     {data.queue?<p>Cola de conteo: {fmt(data.queue.quantity)} · {data.queue.date.slice(0,10)} · {data.queue.decision==='approved_for_opening'?'aprobado':data.queue.decision==='recount_required'?'reconteo':'pendiente'}.</p>:null}
    </div>
    {data.movements.length?<div className="divide-y rounded-md border">{data.movements.map((m,i)=><div key={m.movementId+':'+i} className="grid gap-1 p-2 text-xs sm:grid-cols-[90px_1fr_auto]"><div><span className="font-mono">{m.code||'Sin bodega'}</span><p>{m.date?.slice(0,10)||'Sin fecha'}</p><p className="text-muted-foreground">Kardex: {m.syncedAt?.slice(0,10)||'sin corte'}</p></div><div><p className="font-medium">{m.description||m.type||'Sin descripción'}</p><p className="text-muted-foreground">Saldo general reportado: {fmt(m.reportedProductBalance)} (no saldo de esta bodega)</p></div><p className="font-semibold">{fmt(m.quantity)}</p></div>)}</div>:<p className="text-xs text-muted-foreground">Sin movimientos recuperados para este filtro. No demuestra que no existan.</p>}
    <div className="flex items-center justify-between text-xs text-muted-foreground"><span>{fmt(data.total)} movimientos recuperados · página {data.page}</span><div className="flex gap-2"><button type="button" disabled={page<=1} onClick={()=>setPage(p=>p-1)} className="rounded border px-2 py-1 disabled:opacity-40">Anterior</button><button type="button" disabled={page*data.pageSize>=data.total} onClick={()=>setPage(p=>p+1)} className="rounded border px-2 py-1 disabled:opacity-40">Siguiente</button></div></div>
   </>}
  </div>:null}
 </div>;
}

function LocationWorklist(){
 const [scope,setScope]=useState('positive');const [query,setQuery]=useState('');const [search,setSearch]=useState('');const [page,setPage]=useState(1);
 const url=useMemo(()=>'/api/bodega/location-evidence?'+new URLSearchParams({scope,q:search,page:String(page)}),[scope,search,page]);
 const {data,error,isLoading}=useSWR<Locations>(url,fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
 return <section className="space-y-3 rounded-lg border bg-card p-4">
   <h2 className="text-lg font-semibold">Fichas históricas sin código de bodega</h2>
   <p className="text-sm text-muted-foreground">Contrasta ubicación declarada en Laudus con la ficha histórica MOTIL. Nunca se copia un saldo consolidado a una bodega ni se da por realizado un conteo.</p>
   {data&&!error?<div className="grid gap-2 sm:grid-cols-3"><div className="rounded border p-3"><p className="text-xs text-muted-foreground">Sin código</p><p className="text-xl font-semibold">{fmt(data.summary.missingWarehouse)}</p></div><div className="rounded border p-3"><p className="text-xs text-muted-foreground">Saldo histórico positivo</p><p className="text-xl font-semibold">{fmt(data.summary.legacyPositive)}</p></div><div className="rounded border p-3"><p className="text-xs text-muted-foreground">Saldo histórico cero</p><p className="text-xl font-semibold">{fmt(data.summary.legacyZero)}</p></div></div>:null}
   <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();setSearch(query.trim());setPage(1);}}>
    <select aria-label="Saldo histórico" value={scope} onChange={e=>{setScope(e.target.value);setPage(1);}} className="rounded border bg-background px-3 py-2 text-sm"><option value="positive">Prioridad: saldo histórico positivo</option><option value="all">Todas las fichas sin código</option><option value="zero">Saldo histórico cero</option><option value="unknown">Otros saldos históricos</option></select>
    <input aria-label="Buscar material" placeholder="Código o nombre" value={query} onChange={e=>setQuery(e.target.value)} className="min-w-0 flex-1 rounded border bg-background px-3 py-2 text-sm"/><button className="rounded border px-3 py-2 text-sm" type="submit">Buscar</button>
   </form>
   {error?<StatePanel tone="error" title="Ubicaciones no verificadas" description="La consulta no entregó un conjunto completo."/>:isLoading||!data?<StatePanel tone="loading" title="Consultando evidencias por bodega"/>:<>
    <div className="divide-y rounded-md border">{data.rows.map(row=><article key={row.id} className="grid gap-2 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div><Link href={'/dashboard/bodega/productos-360?productId='+encodeURIComponent(row.id)} className="font-medium text-primary hover:underline" prefetch={false}>{row.sku||'Sin código'} · {row.name||'Sin nombre'}</Link><p className="text-xs text-muted-foreground">Histórico MOTIL: {fmt(row.legacyQuantity)} · {row.legacySnapshot||'Sin fecha'}</p></div>
      <div><p className="text-sm font-medium">{label[row.status]||'Revisar'}</p><p className="text-xs text-muted-foreground">{row.warehouses.map(w=>`${w.code} ${w.name||''}: ${fmt(w.quantity)} ${row.unit||''}`).join(' · ')||'Ubicación no respaldada'}</p></div>
      <div className="text-xs text-muted-foreground">{row.physicalCount?<p>Último conteo de esta bodega: {fmt(row.physicalCount.quantity)} · {row.physicalCount.countedAt.slice(0,10)} · {row.physicalCount.decision==='approved_for_opening'?'aprobado':row.physicalCount.decision==='recount_required'?'reconteo':'pendiente'}. No sustituye el saldo.</p>:<p>Sin conteo físico individual acreditado en esta bodega.</p>}{row.centralCountAvailable?<Link href={'/dashboard/bodega/conteo-motil?productId='+encodeURIComponent(row.id)} className="text-primary underline" prefetch={false}>Ver conteo Central (002)</Link>:null}</div>
    </article>)}{!data.rows.length?<p className="p-3 text-sm text-muted-foreground">Sin fichas para el filtro.</p>:null}</div>
    <div className="flex justify-between text-xs text-muted-foreground"><span>{fmt(data.total)} fichas · página {data.page}</span><div className="flex gap-2"><button type="button" disabled={page<=1} onClick={()=>setPage(v=>v-1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Anterior</button><button type="button" disabled={page*data.pageSize>=data.total} onClick={()=>setPage(v=>v+1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Siguiente</button></div></div>
   </>}
 </section>;
}

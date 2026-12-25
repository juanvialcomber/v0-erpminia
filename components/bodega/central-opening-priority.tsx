'use client';
import {useState} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {StatePanel} from '@/components/ui/state-panel';

type Row={canonical_product_id:string;sku:string;description:string|null;family:string;unit_of_measure:string;source_quantity:number;catalog_minimum:number;
 source_cutoff:string;counted_quantity:number|null;counted_at:string|null;decision:string|null;has_reference:boolean;has_photo:boolean;count_state:string};
type Payload={warehouseCode:'002';sourceCutoff:string|null;authorityState:string|null;total:number;counts:Record<string,number>;rows:Row[];responsible:Array<{name:string|null;expiresAt:string|null}>;readOnly:true;stockChanged:false};
const labels:Record<string,string>={epp:'EPP',repuesto:'Repuestos',sondaje:'Sondaje',filtro:'Filtros'};
const states:Record<string,string>={pending_count:'Pendiente de conteo',count_recorded:'Conteo registrado · pendiente revisión',approved_recorded:'Conteo aprobado · no activa stock',historical_count:'Conteo anterior al corte · revisar',recount_required:'Reconteo requerido',review_count:'Evidencia ambigua · revisar'};
const fmt=(amount:number|null)=>amount==null?'Sin conteo':new Intl.NumberFormat('es-CL',{maximumFractionDigits:6}).format(amount);
const date=(s:string|null)=>s?new Intl.DateTimeFormat('es-CL',{dateStyle:'short',timeStyle:'short',timeZone:'America/Santiago'}).format(new Date(s)):'Sin fecha';
async function fetcher(url:string):Promise<Payload>{const response=await fetch(url,{credentials:'include',cache:'no-store'});if(!response.ok)throw new Error('Tanda no verificada');return response.json();}
export function CentralOpeningPriority(){
 const {data,error,isLoading,mutate}=useSWR<Payload>('/api/bodega/central-opening-priority',fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
 const [family,setFamily]=useState('all'),[query,setQuery]=useState(''),[page,setPage]=useState(1);
 const filter=(row:Row)=>(family==='all'||row.family===family)&&((row.sku+' '+(row.description||'')).toLowerCase().includes(query.trim().toLowerCase()));
 const filtered=data?.rows.filter(filter)||[],visible=filtered.slice((page-1)*15,page*15);
 if(error)return <StatePanel tone="error" title="Primera tanda no verificada" description="No se muestran saldos ni tareas parciales." />;
 if(isLoading||!data)return <StatePanel tone="loading" title="Calculando primera tanda de conteo"/>;
 return <section className="m-4 space-y-3 rounded-lg border bg-card p-4">
  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Primera tanda · Central (002)</h3><button type="button" className="text-xs text-primary underline" onClick={()=>void mutate()}>Actualizar</button></div>
  <p className="text-xs text-muted-foreground">Prioridad de conteo: {fmt(data.total)} referencias positivas inferiores al mínimo de catálogo en estas cuatro familias, con unidad coincidente. El mínimo es de catálogo, no una meta confirmada de bodega. Corte: {date(data.sourceCutoff)}.</p>
  {data.authorityState!=='laudus_primary'?<p className="rounded border border-amber-500/30 p-2 text-xs">Fuente en revisión: no se admite una apertura.</p>:null}
  <p className="text-xs">Responsables vigentes: {data.responsible.length?data.responsible.map(r=>r.name+(r.expiresAt?' · apoyo hasta '+date(r.expiresAt):'')).join('; '):'Sin asignación verificable'}. Se usa el flujo oficial de conteo, con ubicación/pasillo, referencia y foto opcional. Un conteo no cambia el stock.</p>
  <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{Object.entries(labels).map(([key,label])=><button type="button" key={key} aria-pressed={family===key} className="rounded border p-2 text-left aria-pressed:bg-muted" onClick={()=>{setFamily(key);setPage(1);}}><p className="text-xs text-muted-foreground">{label}</p><p className="text-lg font-semibold">{fmt(data.counts[key])}</p></button>)}</div>
  <div className="flex gap-2"><button type="button" onClick={()=>{setFamily('all');setPage(1);}} className="rounded border px-2 text-sm" aria-pressed={family==='all'}>Todas</button><input aria-label="Buscar en primera tanda" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="Buscar código o descripción" className="min-w-0 flex-1 rounded border bg-background p-2 text-sm"/></div>
  <div className="divide-y rounded-md border">{visible.map(row=><article className="space-y-1 p-3" key={row.canonical_product_id}><div className="flex flex-wrap justify-between gap-2"><div><p className="text-sm font-medium">{row.sku} · {row.description||'Sin descripción'}</p><p className="text-xs text-muted-foreground">{labels[row.family]} · Laudus {fmt(row.source_quantity)} / mínimo catálogo {fmt(row.catalog_minimum)} {row.unit_of_measure}</p></div><span className="text-xs font-medium">{states[row.count_state]||'Revisar evidencia'}</span></div>
   <p className="text-xs text-muted-foreground">Conteo: {fmt(row.counted_quantity)}{row.counted_at?' · '+date(row.counted_at):''} · referencia {row.has_reference?'registrada':'pendiente'} · foto {row.has_photo?'registrada':'sin foto'}</p>
   <Link href={'/dashboard/bodega/conteo-motil?productId='+encodeURIComponent(row.canonical_product_id)} className="text-sm text-primary underline" prefetch={false}>Abrir conteo y evidencia del material</Link>
  </article>)}{!visible.length?<p className="p-3 text-sm text-muted-foreground">Sin candidatos para este filtro en el corte actual.</p>:null}</div>
  <div className="flex justify-between text-xs text-muted-foreground"><span>{fmt(filtered.length)} materiales · página {page}</span><div className="flex gap-2"><button type="button" className="rounded border px-2 py-1 disabled:opacity-40" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</button><button type="button" className="rounded border px-2 py-1 disabled:opacity-40" disabled={page*15>=filtered.length} onClick={()=>setPage(p=>p+1)}>Siguiente</button></div></div>
 </section>;
}

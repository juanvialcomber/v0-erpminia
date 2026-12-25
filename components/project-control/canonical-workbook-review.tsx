'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RPR_DOSSIER_LINK } from '@/lib/legal/rpr-contract-dossier.mjs';
import type { WorkbookCase } from '@/lib/project-control/canonical-workbook-review.mjs';

type Review={readOnly:true;area:string;source:{name:string;sheets:number;rows:number;formulas:number;cutoff:string|null};cases:WorkbookCase[]};
async function read(url:string):Promise<Review>{
  const response=await fetch(url,{cache:'no-store',credentials:'include'});
  const body=await response.json().catch(()=>null);
  if(!response.ok||body?.readOnly!==true||!Array.isArray(body.cases))throw new Error(body?.error||'No se pudo consultar la fuente.');
  return body;
}
export function CanonicalWorkbookReview({ legalPilotOnError = false }: { legalPilotOnError?: boolean } = {}){
  const [open,setOpen]=useState(false);
  const details=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    if(window.location.hash==='#excel-contratos'&&details.current)details.current.open=true;
  },[]);
  const {data,error,isLoading,mutate}=useSWR<Review>(open?'/api/project-control/canonical-workbook-review':null,read,
    {revalidateOnFocus:false,shouldRetryOnError:false});
  return <section id="excel-contratos" aria-label="Casos del Excel de contratos" className="scroll-mt-20 rounded-xl bg-card p-4">
    <details ref={details} onToggle={e=>{if(e.currentTarget.open)setOpen(true)}}>
      <summary className="cursor-pointer rounded-sm text-sm font-medium focus-visible:ring-2 focus-visible:ring-primary">
        <FileSpreadsheet className="mr-2 inline size-4" aria-hidden="true"/>Revisar casos del Excel de contratos
      </summary>
      {isLoading?<p role="status" className="mt-3 text-sm text-muted-foreground">Verificando cobertura de la fuente…</p>:null}
      {error?<div role="alert" className="mt-3 space-y-2 text-sm"><p>{error.message}</p><Button type="button" variant="ghost" onClick={()=>void mutate()}>Reintentar</Button>{legalPilotOnError&&<Link href={RPR_DOSSIER_LINK} className="inline-flex min-h-10 items-center rounded-md bg-card px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-primary">Abrir expediente piloto</Link>}</div>:null}
      {!error&&data?<div className="mt-3 space-y-3">
        <header className="rounded-md bg-muted/45 p-3">
          <p className="break-words text-sm font-medium">{data.source.name}</p>
          <p className="mt-1 text-xs text-muted-foreground">Fuente canónica · {data.source.sheets} hojas · {data.source.rows.toLocaleString('es-CL')} filas · {data.source.formulas.toLocaleString('es-CL')} fórmulas sin recalcular</p>
          <p className="mt-1 text-xs text-muted-foreground">{data.source.cutoff?'Corte registrado: '+data.source.cutoff:'Corte oficial por confirmar'}. No se registran aprobaciones ni se cambian importes.</p>
        </header>
        {data.cases.length?<ul className="space-y-2">{data.cases.map(item=><li key={item.code} className="space-y-1 rounded-md bg-muted/35 p-3">
          <p className="text-sm font-semibold">{item.label}</p>
          <p className="break-words text-xs text-muted-foreground">{item.sheet} · {item.reference}</p>
          <p className="text-sm leading-6">{item.finding}</p>
          {item.href?<Link href={item.href} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-card px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-primary">{data.area==='legal'?'Abrir expediente RPR · F-55':'Abrir ficha de la factura 55'} <ArrowRight className="size-4" aria-hidden="true"/></Link>:null}
        </li>)}</ul>:<p className="text-sm text-muted-foreground">No hay casos de revisión asignados a esta área en esta fuente.</p>}
      </div>:null}
    </details>
  </section>;
}

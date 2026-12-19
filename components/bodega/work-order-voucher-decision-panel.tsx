'use client';

import Link from 'next/link';
import {useState} from 'react';
import useSWR from 'swr';
import {ArrowRight} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useModuleAccess} from '@/hooks/use-module-access';
import type {VoucherShortageDecision} from '@/lib/bodega/work-order-voucher-decision.mjs';

type Payload={requirementId:string;workOrder:string|null;productId:string;productCode:string|null;productName:string|null;decision:VoucherShortageDecision;checkedAt:string};
const clock=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'});
const fetcher=async ([url]:readonly [string,string,string]):Promise<Payload>=>{
  const r=await fetch(url,{credentials:'include',cache:'no-store'});
  const data=await r.json().catch(()=>null);
  if(!r.ok)throw new Error(data?.error||'No fue posible verificar el corte.');
  return data;
};

export function WorkOrderVoucherDecisionPanel({requirementId}:{requirementId:string}) {
  const [open,setOpen]=useState(false);
  const access=useModuleAccess();
  const session=access.ready&&access.canView('bodega_inventario')&&access.organizationId&&access.userId?[access.organizationId,access.userId] as const:null;
  const {data,error,isLoading,mutate}=useSWR(open&&session?['/api/bodega/maintenance-supply/voucher-decision?requirementId='+encodeURIComponent(requirementId),...session] as const:null,fetcher,
    {revalidateOnFocus:true,shouldRetryOnError:false});
  if(!session)return null;
  const result=!error&&data?.requirementId===requirementId?data:null;
  const decision=result?.decision;
  const v=decision?.values;
  const qty=(value:string|null)=>value===null?'Sin verificación':value.replace('.',',')+' '+v?.unit;
  return <section className="mt-3 space-y-2" aria-label="Saldo Central y vales de esta OT">
    <Button variant="outline" size="sm" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open?'Ocultar saldo y vales':'Revisar saldo Central y vales'}
    </Button>
    {open&&<div className="space-y-3 rounded-lg bg-muted/45 p-3 sm:p-4">
      {!result||!decision?<div className="space-y-2">
        <p role="status" className="text-sm">{isLoading?'Verificando la OT y su material…':error?.message??'No se pudo verificar el corte de este material.'}</p>
        {!isLoading&&<Button type="button" variant="ghost" size="sm" onClick={()=>void mutate()}>Reintentar</Button>}
      </div>:<>
        <div className="flex flex-wrap justify-between gap-2">
          <div><h3 className="text-base font-medium">{decision.label}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{result.workOrder??'OT'} · {result.productCode??result.productName??'Material'}</p></div>
          <p className="text-xs text-muted-foreground">Central (002) · {clock.format(new Date(result.checkedAt))} (Chile)</p>
        </div>
        <p className="text-sm">{decision.detail}</p>
        {v&&<dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['Solicitado en la OT',qty(v.requested)],['Retiro físico registrado en vales',qty(v.handed)],
            ['Salida de stock registrada',qty(v.posted)],['Por conciliar con stock',qty(v.pendingReconciliation)],
            ['Pendiente según vales',qty(v.remaining)],['Disponible en Central',qty(v.available)],
          ].map(([label,value])=><div key={label} className="rounded-md bg-background/55 p-2.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
        </dl>}
        {v?.deliveryFolios?.length?<details className="rounded-md bg-background/55 p-3">
          <summary className="cursor-pointer text-sm font-medium">Ver entregas por vale ({v.deliveryFolios.length})</summary>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">{v.deliveryFolios.map(f=><li key={f.folio} className="rounded-md border p-2.5 text-sm">
            <Link href={'/dashboard/bodega/vales?folio='+encodeURIComponent(f.folio)} prefetch={false}
              className="inline-flex min-h-10 items-center gap-2 underline underline-offset-4">
              Vale VC-{f.folio.padStart(6,'0')} <ArrowRight aria-hidden="true" className="size-3"/>
            </Link>
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 text-xs">
              <dt>Entregado físicamente</dt><dd>{qty(f.handed)}</dd>
              <dt>Registrado en stock</dt><dd>{qty(f.posted)}</dd>
              <dt>En cola de conciliación</dt><dd>{qty(f.pending)}</dd>
              {f.untracked!=='0'&&<><dt>Sin movimiento ni registro en cola</dt><dd>{qty(f.untracked)}</dd></>}
            </dl>
          </li>)}</ul>
        </details>:null}
        {v?.activeFolios.length?<ul className="space-y-1 text-sm" aria-label="Vales vigentes de esta OT y material">{v.activeFolios.map(f=><li key={f.folio}>
          <Link href={'/dashboard/bodega/vales?folio='+encodeURIComponent(f.folio)} prefetch={false} className="inline-flex min-h-10 items-center gap-2 underline underline-offset-4">
            Vale VC-{f.folio.padStart(6,'0')} <ArrowRight aria-hidden="true" className="size-3"/>
          </Link> <span className="text-muted-foreground">{f.status==='approved'?'Aprobado':'Por aprobar'} · {qty(f.remaining)} pendientes</span>
        </li>)}</ul>:null}
        {(decision.key==='opening'||decision.key==='unverified')&&<Link
          href={'/dashboard/bodega/conciliar?productId='+encodeURIComponent(result.productId)} prefetch={false} className="inline-flex min-h-10 items-center gap-2 text-sm underline underline-offset-4">
          Revisar este material en Bodega Central <ArrowRight aria-hidden="true" className="size-3"/>
        </Link>}
        <p className="text-xs text-muted-foreground">No modifica existencias, no abre compras y no sustituye la entrega con QR. No usa un saldo de Laudus.</p>
      </>}
    </div>}
  </section>;
}

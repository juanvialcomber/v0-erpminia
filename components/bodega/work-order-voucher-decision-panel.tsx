'use client';

import Link from 'next/link';
import {useState} from 'react';
import useSWR from 'swr';
import {ArrowRight} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useModuleAccess} from '@/hooks/use-module-access';
import {com02CaseHref,com02CaseReferences} from '@/lib/procurement/com02-case-reference.mjs';
import type {Replenishment} from '@/lib/bodega/replenishment-review.mjs';
import type {VoucherShortageDecision} from '@/lib/bodega/work-order-voucher-decision.mjs';

type Payload={requirementId:string;workOrder:string|null;productId:string;productCode:string|null;productName:string|null;decision:VoucherShortageDecision;receiptTrail:Replenishment|null;checkedAt:string};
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
  const trail=result?.receiptTrail;
  const linkedOrder=trail?.orderNumber&&com02CaseReferences(null,trail.orderNumber).oc;
  const receiptQty=(value:string|null)=>value===null?'Sin registro':value.replace('.',',')+(trail?.unit?' '+trail.unit:'');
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
        {v&&<details className="rounded-md bg-background/55 p-3">
          <summary className="cursor-pointer text-sm font-medium">Compra y recepción del mismo requerimiento</summary>
          <div className="mt-2 space-y-2 text-sm">
            {!trail||trail.state==='unavailable'?<p>No se pudo verificar la compra de este requerimiento.</p>
              :trail.state==='not_linked'?<p>Sin solicitud operativa vinculada al requerimiento.</p>
              :trail.state==='review'?<p>Los vínculos o las cantidades no son concluyentes. Revisar el origen antes de atribuir una compra.</p>
              :<>
                <p>Solicitud {trail.requestNumber??'sin referencia'}{trail.orderNumber&&' · OC '+trail.orderNumber}</p>
                {trail.ordered!==null&&<p>Ordenado: {receiptQty(trail.ordered)} · Aceptado en recepción: {receiptQty(trail.accepted)}{trail.state==='receipt_partial'?' (parcial)':''}</p>}
                {trail.receiptLines?.length?<ul className="space-y-1" aria-label="Líneas de recepción verificadas">{trail.receiptLines.map(r=><li key={r.id} className="rounded-md border p-2">
                  <p className="font-medium">Recepción {r.receiptNumber} · {clock.format(new Date(r.receivedAt))} (Chile)</p>
                  <p className="text-xs tabular-nums">Recibido: {receiptQty(r.received)} · Aceptado: {receiptQty(r.accepted)} · Rechazado: {receiptQty(r.rejected)}</p>
                </li>)}</ul>:null}
                {linkedOrder&&access.canView('fin_compras')&&v.deliveryFolios?.length?<ul className="space-y-1" aria-label="Consultar OC y vale en COM-02">{v.deliveryFolios.map(f=><li key={f.folio}>
                  <Link href={com02CaseHref(f.folio,linkedOrder)} prefetch={false} className="inline-flex min-h-10 items-center gap-2 underline underline-offset-4">
                    Revisar OC y vale VC-{f.folio.padStart(6,'0')} <ArrowRight aria-hidden="true" className="size-3"/>
                  </Link>
                </li>)}</ul>:null}
              </>}
            <p className="text-xs text-muted-foreground">La recepción y los vales se muestran por el mismo requerimiento, OT y material. No acreditan que la entrega provenga físicamente de esa recepción; no se suman ni descuentan entre sí.</p>
          </div>
        </details>}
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

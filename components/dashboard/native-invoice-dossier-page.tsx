'use client';

import Link from 'next/link';
import useSWR from 'swr';
import {ArrowLeft,ArrowRight} from 'lucide-react';
import {useModuleAccess} from '@/hooks/use-module-access';
import {StatePanel} from '@/components/ui/state-panel';
import {Button} from '@/components/ui/button';
import {InvoiceReconciliationAction} from './invoice-reconciliation-action';
import type {InvoiceReconciliationMovement} from '@/lib/finance/invoice-reconciliation-action.mjs';
import {MotilInvoiceDecisionCard} from './motil-invoice-decision-card';
import type {InvoiceDecision,TreasuryDecision} from '@/lib/finance/native-invoice-decision.mjs';

type ReconciledMovement={id:string;reconciledAt:string;amountClp:string};
type Payload={operational:InvoiceDecision;treasury:TreasuryDecision;canOpenProcurement:boolean;canReconcile?:boolean;pendingReconciliation?:InvoiceReconciliationMovement[];reconciledMovements?:ReconciledMovement[];checkedAt:string};
const reconciliationDate=new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeZone:'America/Santiago'});
const reconciliationAmount=new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0});
const fetchDossier=async ([url]:readonly [string,string,string]):Promise<Payload>=>{
  const r=await fetch(url,{credentials:'include',cache:'no-store'});
  const data=await r.json().catch(()=>null);
  if(!r.ok)throw new Error(data?.error||'La ficha no se pudo verificar.');
  return data;
};

export function NativeInvoiceDossierPage({invoiceId}:{invoiceId:string}){
  const access=useModuleAccess();
  const session=access.ready&&access.canView('fin_finanzas')&&access.organizationId&&access.userId?[access.organizationId,access.userId] as const:null;
  const {data,error,isLoading,mutate}=useSWR(session?['/api/finance/payables/invoice-dossier?invoiceId='+encodeURIComponent(invoiceId),...session] as const:null,fetchDossier,{revalidateOnFocus:true,shouldRetryOnError:false});
  const exact=!error&&data?.operational?.invoiceId===invoiceId.toLowerCase()?data:null;
  return <main className="mx-auto max-w-5xl space-y-4">
    <Link href="/dashboard/finanzas/pagos#acciones-motil" prefetch={false} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium"><ArrowLeft aria-hidden="true" className="size-4"/> Volver a qué falta para pagar</Link>
    {exact?<><MotilInvoiceDecisionCard operational={exact.operational} treasury={exact.treasury}/>
      {exact.canReconcile&&access.canEdit('fin_finanzas')&&<InvoiceReconciliationAction key={invoiceId} invoiceId={invoiceId} payments={exact.pendingReconciliation??[]} onSaved={()=>void mutate()}/>}
      {Array.isArray(exact.reconciledMovements)&&<section aria-label="Movimientos conciliados" className="rounded-lg border p-4">
        <h2 className="font-semibold">Movimientos conciliados</h2>
        {exact.reconciledMovements.length===0?<p className="text-sm text-muted-foreground">No hay movimientos conciliados para esta factura.</p>:
          <ul className="divide-y">{exact.reconciledMovements.map(row=><li key={row.id} className="flex flex-wrap justify-between gap-2 py-2">
            <time dateTime={row.reconciledAt}>{reconciliationDate.format(new Date(row.reconciledAt))}</time>
            <span>{reconciliationAmount.format(BigInt(row.amountClp))}</span>
          </li>)}</ul>}
      </section>}
      {exact.canOpenProcurement&&<Link href={'/dashboard/compras/facturas?facturaMotil='+encodeURIComponent(invoiceId)} prefetch={false} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium">
        Revisar esta factura en Compras <ArrowRight aria-hidden="true" className="size-4"/>
      </Link>}
    </>:<>
      <StatePanel tone={!access.ready&&!access.error||isLoading?'loading':!session?'warning':'error'}
        title={!access.ready&&!access.error||isLoading?'Verificando factura MOTIL':!session?'Acceso a Finanzas no disponible':'No se pudo verificar esta factura'}
        description={error?.message??(session&&!isLoading?'No se abre otra factura ni se usa una coincidencia por folio.':undefined)}/>
      {session&&!isLoading&&<Button type="button" variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}
    </>}
  </main>;
}

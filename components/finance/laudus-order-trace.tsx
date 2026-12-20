'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { financeConciliationReturnHref, focusLaudusInvoice } from '@/lib/finance/laudus-case-navigation.mjs';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { LaudusInvoicePayments } from '@/components/finance/laudus-invoice-payments';
import { LaudusInvoiceLines, useLaudusInvoiceLines } from '@/components/finance/laudus-invoice-lines';
import { PurchaseEvidenceRequest } from '@/components/finance/purchase-evidence-request';
import { OrderReceiptEvidence } from '@/components/procurement/order-receipt-evidence';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isReviewedServiceFocus, REVIEWED_SERVICE_KEYS } from '@/lib/finance/laudus-service-evidence.mjs';
import { isLaudusOrderId, type LaudusTraceInvoice } from '@/lib/finance/laudus-order-trace.mjs';

type Result = {
  order: { id: string; number: string | null; supplier: string | null; issuedAt: string | null; total: string | null; currency: string | null; syncedAt: string | null; canonicalId: string | null };
  invoices: LaudusTraceInvoice[];
};
type InvoiceOrderLookup = {invoice:{id:string;number:string|null};orderIds:string[];readOnly:true};
async function read<T>(url: string): Promise<T> {
  const result = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const body = await result.json().catch(() => null);
  if (!result.ok || !body) throw new Error(body?.error || 'No se pudo consultar la OC.');
  return body;
}

const formatMoney = (raw: string | null, currency: string | null) => {
  if (!raw || !/^-?\d{1,30}(?:\.\d{1,12})?$/.test(raw)) return 'Sin monto verificable';
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return 'Moneda sin verificar';
  const [whole, fraction] = raw.replace(/^-/, '').split('.');
  const decimal = fraction?.replace(/0+$/, '');
  return currency + ' ' + (raw.startsWith('-') ? '−' : '') + BigInt(whole).toLocaleString('es-CL') + (decimal ? ',' + decimal : '');
};
const dateLabel = (value: string | null) => {
  if (!value) return 'Sin fecha';
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00-03:00' : value);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'America/Santiago' }).format(parsed) : 'Sin fecha';
};
const statusLabels: Record<string, string> = {
  partially_paid: 'Pago parcial en Laudus',
  paid: 'Pagada según Laudus',
  unpaid: 'Laudus informa pendiente de pago',
  credit_adjustment: 'Ajuste de crédito en Laudus',
};

function InvoiceCard({invoice,order,selected=false,serviceEvidence=false}:{
  invoice:LaudusTraceInvoice;order:Result['order'];selected?:boolean;serviceEvidence?:boolean;
}) {
  return <article className={`space-y-2 rounded-lg p-3 text-sm ${selected?'bg-primary/12':'bg-muted/40'}`}>
            {selected?<p className="text-xs font-semibold">Factura consultada</p>:null}
            <div className="flex flex-wrap justify-between gap-1">
              <h4 className="font-medium">{invoice.number ? 'Factura ' + invoice.number : 'Factura sin folio verificado'} · ID Laudus {invoice.id}</h4>
              <span>{(invoice.paymentStatus && statusLabels[invoice.paymentStatus]) || 'Pago sin estado verificado'}</span>
            </div>
            {serviceEvidence && <div className="rounded-lg bg-card p-3">
              <p className="font-semibold">Conformidad del servicio por verificar</p>
              <p className="mt-1 text-xs text-muted-foreground">Pide al área solicitante el acta o el avance visado para el período y las partidas facturadas. Una recepción de Bodega no reemplaza ese respaldo.</p>
            </div>}
            <dl className="grid gap-2 sm:grid-cols-3">
              {[['Total factura',invoice.total],['Aplicado en Laudus',invoice.paid],['Saldo según Laudus',invoice.outstanding]].map(([label, raw]) => <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{formatMoney(raw, invoice.currency)}</dd>
              </div>)}
            </dl>
            <p className="text-xs text-muted-foreground">Último pago informado: {dateLabel(invoice.lastPaymentAt)}. Los importes corresponden a la factura completa, no al total de la OC. Conciliación bancaria no verificada en esta consulta.</p>
            <p className="break-words text-xs text-muted-foreground">{invoice.guides.length ? 'Guías identificadas en la factura: ' + invoice.guides.map(guide => guide.number || 'ID ' + guide.id).join(', ') : 'Sin guía identificada en la traza de la factura.'}</p>
            {(invoice.otherOrders > 0 || invoice.partialOrigin) && <p className="text-xs font-medium">La factura tiene otros orígenes o trazas sin resolver. No atribuyas el total a esta OC.</p>}
            <LaudusInvoiceLines invoiceId={invoice.id}/>
            <LaudusInvoicePayments invoiceId={invoice.id}/>
            <PurchaseEvidenceRequest recommendation={serviceEvidence?'service':undefined} orderId={order.id} orderNumber={order.number}
              invoiceId={invoice.id} invoiceNumber={invoice.number} supplier={order.supplier}/>
          </article>;
}

function OptionalOrderReceipt({canonicalId}:{canonicalId:string|null}) {
  const [opened,setOpened]=useState(false);
  return <details className="rounded-lg bg-muted/35 p-3" onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Consultar recepción de la OC, si corresponde</summary>
    <p className="my-2 text-xs text-muted-foreground">La recepción de la OC queda aparte y no acredita conformidad de servicios ni respaldo de cada factura.</p>
    {opened&&<OrderReceiptEvidence orderId={canonicalId} showPurchaseLink/>}
  </details>;
}

export function LaudusOrderTrace() {
  const [input, setInput] = useState('');
  const [lookup, setLookup] = useState('');
  const [invoiceId,setInvoiceId]=useState('');
  const [returnHref,setReturnHref]=useState<string|null>(null);
  useEffect(() => {
    const params=new URLSearchParams(window.location.search);
    const invoice=params.get('facturaId'), value=params.get('laudusId');
    setReturnHref(financeConciliationReturnHref(params));
    if (isLaudusOrderId(invoice)) setInvoiceId(invoice);
    else if (isLaudusOrderId(value)) { setInput(value); setLookup(value); }

  }, []);
  const invoiceLookup=useSWR<InvoiceOrderLookup>(
    invoiceId?'/api/finance/laudus-order-trace?invoiceId='+encodeURIComponent(invoiceId):null,
    read<InvoiceOrderLookup>,{shouldRetryOnError:false,revalidateOnFocus:false},
  );
  const candidates=invoiceLookup.data?.readOnly===true&&invoiceLookup.data.invoice.id===invoiceId
    ?invoiceLookup.data.orderIds.filter(isLaudusOrderId):[];
  const linkedOrder=candidates.length===1?candidates[0]:'';
  const orderId=lookup||linkedOrder;
  const { data, error, isLoading, mutate } = useSWR<Result>(
    orderId ? '/api/finance/laudus-order-trace?id=' + encodeURIComponent(orderId) : null,
    read<Result>, { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const invoiceView=focusLaudusInvoice(data?.invoices??[],invoiceId);
  const serviceCandidate=data?.order.id===orderId && orderId===REVIEWED_SERVICE_KEYS.orderId
    && invoiceView.selected?.id===REVIEWED_SERVICE_KEYS.invoiceId;
  const sourceLines=useLaudusInvoiceLines(serviceCandidate?REVIEWED_SERVICE_KEYS.invoiceId:null);
  const serviceEvidence=serviceCandidate && !sourceLines.error &&
    sourceLines.data?.invoiceId===invoiceView.selected?.id &&
    isReviewedServiceFocus(sourceLines.data?.serviceEvidence,invoiceView.selected,orderId);
  return <section id="consulta-laudus" className="scroll-mt-20 space-y-3 rounded-xl bg-card p-4" aria-label="Consulta de una OC Laudus">
    <header>
      {returnHref?<Link className="mb-2 inline-flex min-h-10 items-center gap-2 rounded-md bg-muted/70 px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary" href={returnHref}>
        <ArrowLeft className="size-4" aria-hidden="true"/>Volver a conciliación
      </Link>:null}
      <h2 className="text-lg font-semibold">Consultar una OC Laudus</h2>
      <p className="mt-1 text-sm text-muted-foreground">Busca por ID interno Laudus, no por folio impreso. Verás las facturas vinculadas y los pagos informados por la fuente.</p></header>
    <form className="flex flex-wrap gap-2" onSubmit={event => {
      event.preventDefault();
      const value = input.trim();
      if (!isLaudusOrderId(value)) return;
      if (value === orderId) void mutate();
      else setLookup(value);
    }}>
      <Input aria-label="ID interno de la OC Laudus" inputMode="numeric" maxLength={24} className="min-w-0 flex-1 basis-48"
        value={input} onChange={event => { setInput(event.target.value); setLookup(''); setInvoiceId(''); }} placeholder="ID interno Laudus" />
      <Button type="submit" variant="outline" disabled={!isLaudusOrderId(input.trim())}>Buscar OC</Button>
    </form>
    {invoiceId?<div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm">
      {invoiceLookup.isLoading?<p role="status">Buscando órdenes por ID interno de factura…</p>:null}
      {invoiceLookup.error?<p role="alert">{invoiceLookup.error.message}</p>:null}
      {invoiceLookup.data?<><p className="font-medium">{invoiceLookup.data.invoice.number?'Factura '+invoiceLookup.data.invoice.number:'Factura Laudus'} · ID {invoiceId}</p>
        {candidates.length===0?<p>No se encontró una OC con vínculo exacto en la evidencia consultada.</p>:
        candidates.length===1?<p>Vínculo de origen al ID de OC {linkedOrder}. No verifica todas las partidas de la factura.</p>:
        <><p>La factura tiene varias OC de origen. Selecciona una; no se atribuye el total de la factura a ninguna.</p><div className="flex flex-wrap gap-2">
        {candidates.map(candidate=><Button type="button" key={candidate} variant="outline" aria-pressed={lookup===candidate} onClick={()=>{setLookup(candidate);setInput(candidate)}}>OC ID {candidate}</Button>)}
        </div></>}</>:null}
    </div>:null}
    {error ? <p role="alert"  className="text-sm text-destructive">{error.message}</p> :
      isLoading ? <p role="status" className="text-sm text-muted-foreground">Revisando documentos vinculados…</p> :
      data && data.order.id === orderId ? <div className="space-y-3">
        <div className="space-y-1 rounded-md bg-muted/40 p-3 text-sm">
          <h3 className="break-words font-semibold">{data.order.number ? 'OC ' + data.order.number + ' · ' : ''}ID Laudus {data.order.id}{data.order.supplier ? ' · ' + data.order.supplier : ''}</h3>
          <p className="text-xs text-muted-foreground">Emitida: {dateLabel(data.order.issuedAt)} · Última sincronización: {dateLabel(data.order.syncedAt)}</p>
          <p>{data.order.total === null ? 'Laudus no informa el total de la OC.' : 'Total de la OC: ' + formatMoney(data.order.total, data.order.currency)}</p>
          <p>{data.order.canonicalId ? 'La fuente registra una referencia de OC canónica; no acredita recepción física.' : 'Sin vínculo canónico de OC registrado en Laudus.'}</p>
        </div>
        {data.invoices.length ? <div className="space-y-2">
          <h3 className="text-sm font-semibold">Facturas con vínculo exacto a esta OC</h3>
          {invoiceView.state==='all'?invoiceView.others.map(invoice=><InvoiceCard key={invoice.id} invoice={invoice} order={data.order}/>):<>
            {invoiceView.selected?<InvoiceCard key={invoiceId} selected invoice={invoiceView.selected} order={data.order} serviceEvidence={serviceEvidence}/>:
              <p className="rounded-lg bg-muted/50 p-3 text-sm" role="status">
                {invoiceView.state==='ambiguous'?'La factura solicitada aparece más de una vez. No se muestran sus importes.':'La factura solicitada no aparece entre los vínculos de esta OC. Las demás facturas no la sustituyen.'}
              </p>}
            {invoiceView.others.length?<details key={orderId+':'+invoiceId} className="space-y-2 rounded-lg bg-muted/35 p-3">
              <summary className="min-h-10 cursor-pointer pt-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-primary">Ver otras facturas ({invoiceView.others.length})</summary>
              {invoiceView.others.map(invoice=><InvoiceCard key={invoice.id} invoice={invoice} order={data.order}/>)}
            </details>:null}
          </>}
        </div> : <p className="text-sm text-muted-foreground">{invoiceId?'No se pudo verificar la factura solicitada entre los vínculos de esta OC.':'No hay facturas con vínculo exacto en la evidencia sincronizada. Esto no demuestra que no existan facturas.'}</p>}
        {!invoiceId?<OrderReceiptEvidence orderId={data.order.canonicalId} showPurchaseLink/>:
          invoiceView.selected && !serviceEvidence?<OptionalOrderReceipt key={orderId+':'+invoiceId} canonicalId={data.order.canonicalId}/>:null}
      </div> : null}
  </section>;
}

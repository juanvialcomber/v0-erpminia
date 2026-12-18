'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {invoiceDossierHref} from '@/lib/finance/native-invoice-decision.mjs';
import { isInvoiceCurrency } from '@/lib/procurement/invoice-currency.mjs';
import { buildPaymentPlan } from '@/lib/finance/payment-plan';
import {ServiceConformitySignal} from '@/components/procurement/service-conformity-workspace';
import type { NativePaymentCase } from '@/lib/finance/motil-payment-handoff.mjs';
import useSWR from 'swr';
import { CheckCircle2, Clock3, Landmark, ReceiptText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const fetcher = async (url: string) => {
  const response = await fetch(url, { credentials: 'include' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudo cargar cuentas por pagar');
  return payload;
};

const money = (value: unknown, currency?: string | null) => {
  if (!isInvoiceCurrency(currency)) return 'Moneda sin verificar';
  try {
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency, maximumFractionDigits: currency === 'CLP' ? 0 : 2 }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString('es-CL')}`;
  }
};
const number = (value: unknown) => Number(value || 0).toLocaleString('es-CL', { maximumFractionDigits: 1 });
const localDate = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

type Payable = {
  invoice_id?:string; id:string; invoice_number:string; supplier_name:string; approved_amount:number; paid_amount:number; outstanding_amount:number; due_date?:string|null; days_to_due?:number|null; status:string; currency:string };
type Payment = { id:string; payable_id:string; amount:number; currency:string; payment_date:string; payment_reference?:string|null; notes?:string|null; reconciled_at?:string|null; reconciliation_reference?:string|null; reconciliation_notes?:string|null };
type ObservedPayable = { purchase_invoice_external_id:string; doc_number?:string|null; supplier_name?:string|null; issued_date?:string|null; due_date?:string|null; total_amount:number; currency:string; paid_amount:number; outstanding_amount:number; payment_count:number; last_payment_at?:string|null; payment_status:string };
type ObservedPayables = { source:string; readOnly:boolean; openItems:number; openAmountClp:number; partiallyPaidItems:number; unpaidItems:number; items:ObservedPayable[]; semantics:string };
type PaymentReviewRow = { purchase_invoice_external_id:string; doc_number?:string|null; supplier_name?:string|null; total_amount:number; currency:string; paid_amount:number; excess_amount:number; payment_count:number; last_payment_at?:string|null; review_reason:'exact_double_total'|'additional_partial_excess' };
type PaymentReview = { source:string; readOnly:boolean; itemCount:number; excessAmountClp:number; exactDoubleCount:number; exactDoubleAmountClp:number; additionalPartialCount:number; additionalPartialAmountClp:number; rows:PaymentReviewRow[]; semantics:string };
type DialogMode = 'due' | 'pay' | 'reconcile' | null;
type PaymentRequest = {
  id:string;payable_id:string;amount:number;currency:string;requested_payment_date?:string|null;status:string;required_signatures:number;request_note?:string|null;created_by:string;created_at:string;
  approved_signatures:number;rejected_signatures:number;can_current_user_sign:boolean;
  payable?:{invoice_number:string;supplier_name:string;approved_amount:number;due_date?:string|null;status:string;paid_amount:number;outstanding_amount:number}|null;
};
type PaymentRequestsPayload={data:PaymentRequest[];policy:{separation:string;execution:string}};

export default function PayablesPage() {
  const [showHistory,setShowHistory]=useState(false);
  const [showAllCases,setShowAllCases]=useState(false);
  const { data, error, isLoading, mutate } = useSWR('/api/finance/payables?scope=motil', fetcher);
  const {data:handoff,error:handoffError,isLoading:handoffLoading,mutate:refreshHandoff}=useSWR<{rows:NativePaymentCase[];total:number}>('/api/finance/payables/next-actions',fetcher);
  const {data:historicalData,error:historicalError,isLoading:historicalLoading,mutate:refreshHistory}=useSWR(showHistory?'/api/finance/payables?scope=laudus':null,fetcher,{revalidateOnFocus:false});
  const handoffHref=(row:NativePaymentCase)=>'/dashboard/compras/facturas?facturaMotil='+encodeURIComponent(row.invoiceId);
  const canEdit = data?.canEdit === true;
  const canOpenProcurement=data?.canOpenProcurement===true;
  const { data: paymentRequestsData, mutate: mutatePaymentRequests } = useSWR<PaymentRequestsPayload>(canEdit ? '/api/finance/payment-requests' : null, fetcher);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [selectedPayable, setSelectedPayable] = useState<Payable | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [dueDate, setDueDate] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentProofChecked,setPaymentProofChecked]=useState(false);
  const [paymentNotes, setPaymentNotes] = useState('');
  const [reconciliationReference, setReconciliationReference] = useState('');
  const [reconciliationNotes, setReconciliationNotes] = useState('');
  const [signatureConfirm,setSignatureConfirm]=useState<{id:string;decision:'approved'|'rejected'}|null>(null);
  const [signatureNote,setSignatureNote]=useState('');

  const payables: Payable[] = data?.payables || [];
  const payments: Payment[] = data?.payments || [];
  const nativePayableIds=new Set(payables.map(row=>row.id));
  const nativePaymentRequests=paymentRequestsData?.data.filter(row=>nativePayableIds.has(row.payable_id))??[];
  const observedPayables: ObservedPayables | null = historicalData?.observedPayables || null;
  const paymentReview: PaymentReview | null = historicalData?.paymentReview || null;

  const outstandingByCurrency = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of payables) {
      const currency = row.currency;
      if(!isInvoiceCurrency(currency))continue;
      totals.set(currency, (totals.get(currency) || 0) + Number(row.outstanding_amount || 0));
    }
    return [...totals.entries()].filter(([, value]) => value > 0);
  }, [payables]);

  const isOpenPayable=(row:Payable)=>['awaiting_due_date','open','partially_paid'].includes(row.status)&&Number(row.outstanding_amount)>0;
  const dueMissing = payables.filter((row) => isOpenPayable(row)&&!row.due_date);
  const overdue = payables.filter((row) => row.days_to_due != null && row.days_to_due < 0 && Number(row.outstanding_amount) > 0);
  const unreconciled = payments.filter((row) => !row.reconciled_at);
  const payableWithBalance = payables.filter((row) => isOpenPayable(row)&&row.due_date&&isInvoiceCurrency(row.currency));

  const today = localDate();
  const paymentPlan = useMemo(() => buildPaymentPlan(payables, today), [payables, today]);
  const missingCurrency = payables.filter(row => Number(row.outstanding_amount) > 0 && !/^[A-Z]{3}$/.test(row.currency?.trim().toUpperCase() ?? '')).length;

  const overdueBySupplier = useMemo(() => {
    const groups = new Map<string, { supplierName: string; items: number; amount: number; oldestDays: number }>();
    for (const row of overdue.filter(row => row.currency === 'CLP')) {
      const key = row.supplier_name || 'Sin proveedor';
      const current = groups.get(key) || { supplierName: key, items: 0, amount: 0, oldestDays: 0 };
      current.items += 1;
      current.amount += Number(row.outstanding_amount || 0);
      current.oldestDays = Math.max(current.oldestDays, Math.abs(Number(row.days_to_due || 0)));
      groups.set(key, current);
    }
    const total = [...groups.values()].reduce((sum, item) => sum + item.amount, 0);
    return [...groups.values()]
      .map((item) => ({ ...item, sharePct: total > 0 ? Math.round((item.amount / total) * 1000) / 10 : 0 }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8);
  }, [overdue]);

  const overdueSupplierConcentration = overdueBySupplier.slice(0, 5).reduce((sum, item) => sum + item.sharePct, 0);

  const signPaymentRequest=async()=>{
    if(!signatureConfirm)return;
    if(signatureConfirm.decision==='rejected'&&!signatureNote.trim())return setMessage('El rechazo requiere una observación.');
    setBusy(true);setMessage(null);
    try{
      const response=await fetch('/api/finance/payment-requests',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:signatureConfirm.id,decision:signatureConfirm.decision,note:signatureNote.trim()||null})});
      const payload=await response.json().catch(()=>null);
      if(!response.ok)throw new Error(payload?.error||'No se pudo registrar la firma');
      setMessage(payload.status==='approved'?'Solicitud con firmas completas. Aún no se ejecutó el pago.':payload.status==='rejected'?'Solicitud rechazada.':'Firma registrada; faltan firmas.');
      setSignatureConfirm(null);setSignatureNote('');
      await mutatePaymentRequests();
    }catch(error){setMessage(error instanceof Error?error.message:'No se pudo registrar la firma');}
    finally{setBusy(false);}
  };

  const post = async (body: unknown) => {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch('/api/finance/payables', { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body:JSON.stringify(body) });
      const payload = await response.json().catch(()=>null);
      if (!response.ok) throw new Error(payload?.error || 'No se pudo completar la operación');
      await mutate();
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'No se pudo completar la operación');
      return false;
    } finally { setBusy(false); }
  };

  const closeDialog = () => {
    setDialogMode(null); setSelectedPayable(null); setSelectedPayment(null); setDueDate(''); setPaymentAmount(''); setPaymentDate(''); setPaymentReference(''); setPaymentProofChecked(false); setPaymentNotes(''); setReconciliationReference(''); setReconciliationNotes('');
  };
  const openDue = (row: Payable) => { setSelectedPayable(row); setDueDate(row.due_date || ''); setDialogMode('due'); setMessage(null); };
  const openPay = (row: Payable) => { setSelectedPayable(row); setPaymentAmount(''); setPaymentDate(''); setPaymentReference(''); setPaymentProofChecked(false); setPaymentNotes(''); setDialogMode('pay'); setMessage(null); };
  const openReconcile = (row: Payment) => { setSelectedPayment(row); setReconciliationReference(''); setReconciliationNotes(''); setDialogMode('reconcile'); setMessage(null); };

  const saveDue = async () => {
    if (!selectedPayable || !dueDate) return;
    if (await post({ action:'set_due_date', payableId:selectedPayable.id, dueDate })) closeDialog();
  };
  const savePayment = async () => {
    if (!selectedPayable) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) return setMessage('Ingresa un monto de pago válido.');
    if (amount > Number(selectedPayable.outstanding_amount) + 0.0001) return setMessage('El pago no puede superar el saldo pendiente.');
    if (!paymentDate) return setMessage('Ingresa la fecha real del pago.');
    if (!paymentReference.trim()||!paymentProofChecked) return setMessage('Indica el comprobante y confirma que la salida de caja ya ocurrió.');
    if (await post({ action:'record_payment', payableId:selectedPayable.id, amount, paymentDate, reference:paymentReference.trim(), proofChecked:paymentProofChecked, notes:paymentNotes.trim() || null })) closeDialog();
  };
  const saveReconciliation = async () => {
    if (!selectedPayment) return;
    if (!reconciliationReference.trim()) return setMessage('La conciliación requiere una referencia bancaria o contable.');
    if (await post({ action:'reconcile_payment', paymentId:selectedPayment.id, reference:reconciliationReference.trim(), notes:reconciliationNotes.trim() || null })) closeDialog();
  };

  let nextTitle = 'Empieza con una factura nueva en Compras';
  let nextDescription = 'Sin una obligación nueva aprobada, no hay pago que registrar en MOTIL. Completa el flujo de OC y factura con respaldo; no dupliques facturas históricas de Laudus.';
  const procurementLink=<Link href={canOpenProcurement?'/dashboard/compras/facturas':'/dashboard/traspasos'} className="text-sm font-semibold text-primary underline underline-offset-4">{canOpenProcurement?'Abrir facturas MOTIL':'Ver traspaso con Compras'}</Link>;
  let nextControl: React.ReactNode = procurementLink;
  if (unreconciled.length) {
    nextTitle = 'Conciliar un pago registrado';
    nextDescription = 'Hay un pago registrado en MOTIL pendiente de contrastar con evidencia bancaria. No vuelvas a registrar ese pago.';
    const invoiceId=payables.find(row=>row.id===unreconciled[0].payable_id)?.invoice_id;
    nextControl=invoiceId?<Link href={invoiceDossierHref(invoiceId)} prefetch={false} className="text-sm font-semibold text-primary underline underline-offset-4">Abrir factura y revisar comprobante</Link>:null;
  } else if (dueMissing.length) {
    nextTitle = 'Definir vencimiento';
    nextDescription = `Factura ${dueMissing[0].invoice_number}: la obligación ya está aprobada; falta registrar la fecha que indica el respaldo.`;
    nextControl = <Button onClick={() => openDue(dueMissing[0])} disabled={!canEdit}><Clock3 className="mr-2 h-4 w-4"/>Definir vencimiento</Button>;
  } else if (nativePaymentRequests.some(row=>row.status==='pending_signatures'&&row.can_current_user_sign)) {
    nextTitle='Revisar solicitudes por firmar';
    nextDescription='La firma no ejecuta la transferencia. Revisa el expediente y firma solo si te corresponde.';
    nextControl=<Link href="#firmas-motil" className="text-sm font-semibold text-primary underline underline-offset-4">Ver solicitudes</Link>;
  } else if (payableWithBalance.length) {
    const candidate=payableWithBalance.find(row=>row.days_to_due!=null&&row.days_to_due<0)??payableWithBalance[0];
    nextTitle = 'Revisar obligación aprobada';
    nextDescription = `Factura ${candidate.invoice_number}: registra el pago únicamente si ya se efectuó y tienes el comprobante. Un vencimiento no autoriza pagar.`;
    nextControl = <Button onClick={() => openPay(candidate)} disabled={!canEdit}><ReceiptText className="mr-2 h-4 w-4"/>Registrar pago efectuado</Button>;
  } else if(payables.some(isOpenPayable)) {
    nextTitle='Verificar la moneda en la factura de MOTIL';
    nextDescription='La obligación tiene saldo, pero falta una moneda utilizable. No registres el pago ni supongas que el saldo está en pesos.';
    nextControl=procurementLink;
  } else if(handoff?.rows.length) {
    const item=handoff.rows[0];
    nextTitle=item.label;
    nextDescription=`Factura ${item.invoiceNumber} · Le toca a: ${item.owner}. ${item.detail}`;
    nextControl=<Link href={invoiceDossierHref(item.invoiceId)} prefetch={false} className="text-sm font-semibold text-primary underline underline-offset-4">Abrir factura MOTIL</Link>;
  } else if(handoffError||!handoff) {
    nextTitle='Verificar facturas de Compras';
    nextDescription='La bandeja operativa aún no está confirmada. No interpretes esta lectura como ausencia de pendientes.';
  }

  return <div className="space-y-6">
    <section className="border-b border-border/70 pb-6"><p className="text-sm font-medium text-muted-foreground">Finanzas · Tesorería</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Pagos y vencimientos</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">Planifica vencimientos, registra pagos efectuados y concilia sus comprobantes.</p></section>
    {message ? <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{message}</div> : null}
    {error ? <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error.message}</div> : null}

    <section id="acciones-motil" className="scroll-mt-20 space-y-3 rounded-lg bg-muted/40 p-4" aria-labelledby="acciones-motil-titulo">
      <div><p className="text-xs font-medium text-primary">Acciones en MOTIL</p><h2 id="acciones-motil-titulo" className="text-lg font-semibold">¿Qué falta para pagar?</h2><p className="text-sm text-muted-foreground">Parte por la factura de MOTIL. El respaldo, la aprobación y el pago efectuado se verifican por separado.</p></div>
      {isLoading&&<p className="text-sm">Verificando las obligaciones de MOTIL…</p>}
      {!error&&!isLoading&&data&&<div className="flex flex-col gap-3 rounded-md bg-card p-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-medium text-muted-foreground">Siguiente acción</p><p className="font-semibold">{nextTitle}</p><p className="mt-1 text-sm text-muted-foreground">{nextDescription}</p></div>{nextControl}</div>}
      <div className="space-y-2 rounded-md bg-card p-3">
        <h3 className="text-sm font-semibold">Antes de Tesorería</h3>
        <ServiceConformitySignal/>
        {handoffError?<p role="alert" className="text-sm">No se pudieron verificar los pendientes de Compras. <button type="button" className="underline" onClick={()=>void refreshHandoff()}>Reintentar</button></p>:
          handoffLoading||!handoff?<p role="status" className="text-sm text-muted-foreground">Consultando expedientes MOTIL…</p>:
          !handoff.total?<p className="text-sm text-muted-foreground">No hay otros expedientes de facturas pendientes de revisión en Compras.</p>:
          <><p className="text-xs text-muted-foreground">{handoff.total} expedientes que requieren intervención</p>
          <ul className="space-y-2">{handoff.rows.slice(0,showAllCases?handoff.total:6).map(row=><li key={row.invoiceId} className="grid min-w-0 gap-2 rounded-md bg-muted/40 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0 break-words"><p className="font-medium">Factura {row.invoiceNumber}{row.orderNumber?' · OC '+row.orderNumber:''}</p><p>{row.label} · {row.owner}</p><p className="text-xs text-muted-foreground">{row.detail}</p></div>
            <div className="flex flex-wrap gap-3 text-xs font-medium">
              <Link href={invoiceDossierHref(row.invoiceId)} prefetch={false} className="underline underline-offset-4">Ver ficha de factura {row.invoiceNumber}</Link>
              {canOpenProcurement?<Link href={handoffHref(row)} prefetch={false} className="underline underline-offset-4">Revisar en Compras</Link>:null}
            </div>
          </li>)}</ul>{handoff.total>6?<Button size="sm" variant="ghost" onClick={()=>setShowAllCases(!showAllCases)}>{showAllCases?'Ver menos':'Ver los '+handoff.total+' expedientes'}</Button>:null}</>}
      </div>
      <details className="rounded-md bg-card p-3 text-sm"><summary className="cursor-pointer font-medium">Qué respaldo corresponde</summary>
        <ul className="mt-2 space-y-1 text-muted-foreground"><li><strong>Material:</strong> recepción real y aceptada por Bodega.</li><li><strong>Servicio:</strong> acta o conformidad del área responsable; no una recepción ficticia de materiales.</li><li><strong>Sin OC:</strong> excepción documentada con motivo y responsable. No se incorpora como obligación desde esta bandeja.</li></ul>
      </details>
    </section>

    {canEdit && paymentRequestsData && nativePaymentRequests.some((row)=>row.status==='pending_signatures' && row.can_current_user_sign) ? (
      <Card id="firmas-motil" className="scroll-mt-20 shadow-none">
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div><p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Aprobación humana</p><CardTitle className="mt-1">Solicitudes por firmar</CardTitle><CardDescription>Dos firmas distintas son obligatorias. Firmar no ejecuta la transferencia.</CardDescription></div>
            <Badge variant="outline">{nativePaymentRequests.filter((row)=>row.status==='pending_signatures' && row.can_current_user_sign).length} pendientes</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {nativePaymentRequests.filter((row)=>row.status==='pending_signatures').slice(0,8).map((row)=>(
            <div key={row.id} className="rounded-lg border p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div><p className="text-sm font-semibold">{row.payable?.supplier_name||'Proveedor'} · Factura {row.payable?.invoice_number||'s/n'}</p><p className="mt-1 text-xs text-muted-foreground">{money(row.amount,row.currency)} · {row.approved_signatures}/{row.required_signatures} firmas</p>{row.request_note?<p className="mt-2 text-xs text-muted-foreground">{row.request_note}</p>:null}</div>
                {row.can_current_user_sign ? <div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>{setSignatureConfirm({id:row.id,decision:'rejected'});setSignatureNote('');}}>Rechazar</Button><Button size="sm" onClick={()=>{setSignatureConfirm({id:row.id,decision:'approved'});setSignatureNote('');}}>Aprobar</Button></div>:<Badge variant="secondary">Esperando otra firma</Badge>}
              </div>
              {signatureConfirm?.id===row.id ? <div className="mt-3 space-y-2 border-t pt-3"><p className="text-xs font-medium">{signatureConfirm.decision==='approved'?'Confirmar aprobación':'Motivo del rechazo'}</p>{signatureConfirm.decision==='rejected'?<Textarea value={signatureNote} onChange={(event)=>setSignatureNote(event.target.value)} placeholder="Observación obligatoria"/>:<p className="text-xs text-muted-foreground">Esta firma no ejecuta pago; sólo avanza la solicitud.</p>}<div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={()=>{setSignatureConfirm(null);setSignatureNote('');}}>Cancelar</Button><Button size="sm" disabled={busy||signatureConfirm.decision==='rejected'&&!signatureNote.trim()} onClick={()=>void signPaymentRequest()}>{busy?'Guardando…':'Confirmar'}</Button></div></div>:null}
            </div>
          ))}
          <p className="text-xs text-muted-foreground">{paymentRequestsData.policy.separation} {paymentRequestsData.policy.execution}</p>
        </CardContent>
      </Card>
    ) : null}



    {!error && !isLoading && data ? (
      <section className="space-y-3" aria-label="Plan de pagos a 90 días">
        <div><h2 className="text-lg font-semibold">Plan de pagos · próximos 90 días</h2>
          <p className="text-sm text-muted-foreground">Obligaciones aprobadas en MOTIL, por moneda y fecha de vencimiento. Los tramos no se superponen. No representa caja disponible ni autorización de transferencia.</p>
        </div>
        {missingCurrency > 0 ? <p className="rounded-lg border p-3 text-sm" role="status">{missingCurrency} obligaciones con moneda sin identificar: revisar antes de sumar.</p> : null}
        {paymentPlan.length ? <div className="space-y-3">{paymentPlan.map(group => (
          <Card key={group.currency} className="shadow-none">
            <CardHeader><CardTitle>{group.currency}</CardTitle></CardHeader>
            <CardContent className="grid gap-4 grid-cols-2 md:grid-cols-4">
              {([['Vencidas',group.overdue],['Hoy a 7 días',group.nextSevenDays],['8 a 15 días',group.days8to15],['16 a 30 días',group.days16to30],['31 a 90 días',group.days31to90],['Más de 90 días',group.beyond90],['Sin vencimiento válido',group.undated]] as const).map(([label,bucket]) => (
                <div key={label} className="min-w-0 border-t pt-2"><p className="text-xs text-muted-foreground">{label}</p><p className="font-semibold tabular-nums break-words">{money(bucket.amount,group.currency)}</p><p className="text-xs text-muted-foreground">{bucket.count} obligaciones</p></div>
              ))}
            </CardContent>
          </Card>
        ))}</div> : <p className="rounded-lg border p-4 text-sm text-muted-foreground">No hay obligaciones aprobadas con monto positivo y moneda identificada para programar. El trabajo pendiente de Compras aparece arriba.</p>}
      </section>
    ) : null}

    <details className="rounded-lg border bg-card">
      <summary className="cursor-pointer px-4 py-4 text-sm font-medium">
        Detalle de Tesorería MOTIL
        <span className="mt-1 block text-xs font-normal text-muted-foreground">Obligaciones, proveedores y pagos registrados en MOTIL.</span>
      </summary>
      <div className="space-y-5 border-t p-4">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="shadow-none"><CardContent className="p-5"><p className="text-sm text-muted-foreground">CxP MOTIL pendientes</p>{isLoading || error || !data ? <p className="mt-1 text-2xl font-semibold">—</p> : outstandingByCurrency.length ? <div className="mt-1 space-y-1">{outstandingByCurrency.map(([currency,value]) => <p key={currency} className="text-xl font-semibold">{money(value,currency)}</p>)}</div> : <p className="mt-1 text-2xl font-semibold">0</p>}</CardContent></Card>
          <Card className="shadow-none"><CardContent className="p-5"><p className="text-sm text-muted-foreground">Sin vencimiento</p><p className="mt-1 text-2xl font-semibold">{isLoading || error || !data ? '—' : dueMissing.length}</p></CardContent></Card>
          <Card className="shadow-none"><CardContent className="p-5"><p className="text-sm text-muted-foreground">Vencidas</p><p className="mt-1 text-2xl font-semibold">{isLoading || error || !data ? '—' : overdue.length}</p></CardContent></Card>
          <Card className="shadow-none"><CardContent className="p-5"><p className="text-sm text-muted-foreground">Pagos por conciliar</p><p className="mt-1 text-2xl font-semibold">{isLoading || error || !data ? '—' : unreconciled.length}</p></CardContent></Card>
        </div>

        {overdueBySupplier.length ? (
          <Card className="shadow-none">
            <CardHeader>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Concentración vencida</p>
                  <CardTitle className="mt-1">Proveedores que explican la mayor exposición</CardTitle>
                  <CardDescription>
                    Los cinco principales proveedores concentran {number(overdueSupplierConcentration)}% del saldo vencido. Prioriza revisión por proveedor antes de recorrer factura por factura.
                  </CardDescription>
                </div>
                <Badge variant="outline">{overdue.filter(row => row.currency === 'CLP').length} partidas vencidas en CLP</Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="divide-y rounded-lg border">
                {overdueBySupplier.map((item, index) => (
                  <div key={item.supplierName} className="grid gap-2 px-4 py-3 sm:grid-cols-[42px_minmax(0,1fr)_120px_110px] sm:items-center">
                    <div className="text-xs font-semibold tabular-nums text-muted-foreground">{String(index + 1).padStart(2, '0')}</div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{item.supplierName}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.items} partidas · hasta {item.oldestDays} días de atraso</p>
                    </div>
                    <div className="text-sm font-semibold tabular-nums sm:text-right">{money(item.amount, 'CLP')}</div>
                    <div className="text-xs tabular-nums text-muted-foreground sm:text-right">{number(item.sharePct)}%</div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Concentración observada sobre obligaciones vencidas en pesos chilenos (CLP) en MOTIL. No implica prioridad automática de pago ni evaluación de riesgo del proveedor.
              </p>
            </CardContent>
          </Card>
        ) : null}

        <Card className="shadow-none"><CardHeader><CardTitle>Obligaciones</CardTitle><CardDescription>Detalle completo; la acción prioritaria se concentra arriba.</CardDescription></CardHeader><CardContent className="space-y-3">
          {isLoading ? <p className="text-sm text-muted-foreground">Cargando...</p> : null}
          {!isLoading && !error && data && !payables.length ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No hay cuentas por pagar aprobadas en MOTIL con origen operativo verificado. Esto no significa que la fuente financiera no tenga exposición abierta.</p> : null}
          {payables.map((row)=><div key={row.id} className="rounded-lg border p-4"><div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"><div><div className="flex flex-wrap items-center gap-2"><p className="font-medium">Factura {row.invoice_number}</p><Badge variant="outline">{row.status}</Badge></div><p className="mt-1 text-sm text-muted-foreground">{row.supplier_name} · aprobado {money(row.approved_amount,row.currency)} · pagado {money(row.paid_amount,row.currency)}</p><p className="mt-1 text-sm">Saldo {money(row.outstanding_amount,row.currency)}{row.due_date ? ` · vence ${row.due_date}` : ' · vencimiento pendiente'}</p></div><div className="flex flex-wrap gap-2">{row.invoice_id&&<Button asChild variant="ghost" size="sm"><Link href={invoiceDossierHref(row.invoice_id)} prefetch={false}>Ver ficha</Link></Button>}{!row.due_date && isOpenPayable(row) && canEdit ? <Button size="sm" variant="outline" onClick={()=>openDue(row)}>Definir vencimiento</Button> : null}{row.due_date && isOpenPayable(row) && isInvoiceCurrency(row.currency) && canEdit ? <Button size="sm" variant="outline" onClick={()=>openPay(row)}><ReceiptText className="mr-2 h-4 w-4"/>Registrar pago</Button>:null}</div></div></div>)}
        </CardContent></Card>

        <Card className="shadow-none"><CardHeader><CardTitle>Pagos y conciliación</CardTitle><CardDescription>La conciliación no reconoce gasto; confirma la salida de caja con referencia trazable.</CardDescription></CardHeader><CardContent className="space-y-3">
          {!payments.length ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No hay pagos registrados.</p> : null}
          {payments.map((row)=><div key={row.id} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-medium">{money(row.amount,row.currency)} · {row.payment_date}</p><p className="text-sm text-muted-foreground">{row.payment_reference || 'Sin referencia de pago'}</p></div>{row.reconciled_at ? <Badge><CheckCircle2 className="mr-1 h-3.5 w-3.5"/>Conciliado</Badge> : canEdit ? <Button size="sm" variant="outline" onClick={()=>openReconcile(row)}><Landmark className="mr-2 h-4 w-4"/>Conciliar</Button> : <Badge variant="outline"><Clock3 className="mr-1 h-3.5 w-3.5"/>Pendiente</Badge>}</div>)}
        </CardContent></Card>


      </div>
    </details>

    <details className="rounded-lg bg-muted/40 p-4" onToggle={event=>setShowHistory(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">Consultar historial y excepciones de Laudus</summary>
      {showHistory&&<div className="mt-3 space-y-4">
        <Link href="/dashboard/finanzas/conciliacion" className="text-sm text-muted-foreground underline underline-offset-4">Abrir conciliación histórica</Link>
        {historicalLoading?<p role="status" className="text-sm">Consultando respaldo histórico…</p>:null}
        {historicalError?<p role="alert" className="text-sm">Respaldo histórico no disponible. <button type="button" className="underline" onClick={()=>void refreshHistory()}>Reintentar</button></p>:null}
        {!historicalLoading && !historicalError && historicalData?.sourceAvailability?.observedPayables !== 'available' ? (
          <Card className="shadow-none"><CardContent className="p-4 text-sm" role="status">
            <p className="font-medium">Exposición Laudus no verificable</p>
            <p className="mt-1 text-muted-foreground">{historicalData?.sourceAvailability?.observedPayables === 'incomplete' ? 'La consulta excede su cobertura máxima.' : 'No se pudo consultar la fuente financiera.'} No significa saldo cero.</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void refreshHistory()}>Actualizar consulta</Button>
          </CardContent></Card>
        ) : null}
        {observedPayables && observedPayables.openItems > 0 ? (
          <Card className="shadow-none">
            <CardHeader>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Exposición observada</p>
                  <CardTitle className="mt-1">Exposición financiera observada</CardTitle>
                  <CardDescription>{observedPayables.semantics}</CardDescription>
                </div>
                <Badge variant="outline">Fuente financiera · sólo lectura</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground">Saldo abierto</p>
                  <p className="mt-1 text-xl font-semibold">{money(observedPayables.openAmountClp, 'CLP')}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground">Facturas abiertas</p>
                  <p className="mt-1 text-xl font-semibold">{number(observedPayables.openItems)}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground">Parciales · impagas</p>
                  <p className="mt-1 text-xl font-semibold">{number(observedPayables.partiallyPaidItems)} · {number(observedPayables.unpaidItems)}</p>
                </div>
              </div>
              <div className="divide-y rounded-lg border">
                {observedPayables.items.slice(0, 12).map((row) => (
                  <div key={row.purchase_invoice_external_id} className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_140px_120px] sm:items-center">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{row.supplier_name || 'Proveedor por revisar'} · Factura {row.doc_number || 's/n'}</p>
                      <p className="text-xs text-muted-foreground">{row.payment_status === 'partially_paid' ? 'Pago parcial' : 'Impaga'}{row.due_date ? ` · vence ${String(row.due_date).slice(0,10)}` : ''}</p>
                    </div>
                    <p className="text-xs text-muted-foreground sm:text-right">Pagado {money(row.paid_amount, row.currency)}</p>
                    <p className="text-sm font-semibold tabular-nums sm:text-right">{money(row.outstanding_amount, row.currency)}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">No se puede registrar pago desde estas partidas. Cualquier obligación nueva requiere su propio expediente y aprobación en MOTIL.</p>
            </CardContent>
          </Card>
        ) : null}

        {!historicalLoading && !historicalError && historicalData?.sourceAvailability?.paymentReview !== 'available' ? (
          <Card className="shadow-none"><CardContent className="p-4 text-sm" role="status">
            <p className="font-medium">Revisión de aplicaciones de pago no disponible</p>
            <p className="mt-1 text-muted-foreground">{historicalData?.sourceAvailability?.paymentReview === 'incomplete' ? 'Cobertura incompleta.' : 'No se pudo consultar Laudus.'} No se puede concluir que no existan diferencias.</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void refreshHistory()}>Actualizar consulta</Button>
          </CardContent></Card>
        ) : null}
        {paymentReview && paymentReview.itemCount > 0 ? (
          <Card className="shadow-none">
            <CardHeader>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Requiere revisión</p>
                  <CardTitle className="mt-1">Aplicaciones de pago por revisar</CardTitle>
                  <CardDescription>{paymentReview.semantics}</CardDescription>
                </div>
                <Badge variant="outline">Fuente financiera · sólo lectura</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground">Exceso aplicado</p>
                  <p className="mt-1 text-xl font-semibold">{money(paymentReview.excessAmountClp, 'CLP')}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{number(paymentReview.itemCount)} facturas</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground">Importe equivalente al doble</p>
                  <p className="mt-1 text-xl font-semibold">{number(paymentReview.exactDoubleCount)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{money(paymentReview.exactDoubleAmountClp, 'CLP')}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground">Pago adicional parcial</p>
                  <p className="mt-1 text-xl font-semibold">{number(paymentReview.additionalPartialCount)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{money(paymentReview.additionalPartialAmountClp, 'CLP')}</p>
                </div>
              </div>
              <div className="divide-y rounded-lg border">
                {paymentReview.rows.slice(0, 12).map((row) => (
                  <div key={row.purchase_invoice_external_id} className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_130px_130px] sm:items-center">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{row.supplier_name || 'Proveedor por revisar'} · Factura {row.doc_number || 's/n'}</p>
                      <p className="text-xs text-muted-foreground">{row.review_reason === 'exact_double_total' ? 'Importe aplicado equivalente al doble de la factura' : 'Pago adicional sobre factura'} · {number(row.payment_count)} aplicaciones</p>
                    </div>
                    <p className="text-xs text-muted-foreground sm:text-right">Factura {money(row.total_amount, row.currency)}</p>
                    <p className="text-sm font-semibold tabular-nums sm:text-right">Exceso {money(row.excess_amount, row.currency)}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Revisar comprobantes, anticipos y notas de crédito antes de cualquier ajuste. MOTIL no modifica los registros contables de origen.</p>
            </CardContent>
          </Card>
        ) : null}


      </div>}
    </details>

    <Dialog open={dialogMode==='due'} onOpenChange={(open)=>{ if(!open) closeDialog(); }}><DialogContent><DialogHeader><DialogTitle>Definir vencimiento</DialogTitle><DialogDescription>Factura {selectedPayable?.invoice_number}. Usa la fecha contractual o documental real; Motil no la infiere.</DialogDescription></DialogHeader><div className="space-y-2"><Label>Fecha de vencimiento</Label><Input type="date" value={dueDate} onChange={(e)=>setDueDate(e.target.value)}/></div><DialogFooter><Button variant="outline" onClick={closeDialog}>Cancelar</Button><Button onClick={saveDue} disabled={busy || !dueDate}>{busy?'Guardando…':'Guardar vencimiento'}</Button></DialogFooter></DialogContent></Dialog>

    <Dialog open={dialogMode==='pay'} onOpenChange={(open)=>{ if(!open) closeDialog(); }}><DialogContent><DialogHeader><DialogTitle>Registrar pago</DialogTitle><DialogDescription>Factura {selectedPayable?.invoice_number} · saldo {selectedPayable ? money(selectedPayable.outstanding_amount,selectedPayable.currency) : ''}. Registra sólo una salida de caja efectivamente realizada.</DialogDescription></DialogHeader><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Monto</Label><Input type="number" min="0" step="any" max={selectedPayable?.outstanding_amount} value={paymentAmount} onChange={(e)=>setPaymentAmount(e.target.value)}/></div><div className="space-y-2"><Label>Fecha real de pago</Label><Input type="date" value={paymentDate} onChange={(e)=>setPaymentDate(e.target.value)}/></div></div><div className="space-y-2"><Label>Referencia de pago</Label><Input value={paymentReference} onChange={(e)=>setPaymentReference(e.target.value)} placeholder="Identificador del comprobante" required/></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={paymentProofChecked} onChange={e=>setPaymentProofChecked(e.target.checked)}/>Verifiqué que la salida de caja ya ocurrió.</label><div className="space-y-2"><Label>Notas</Label><Textarea value={paymentNotes} onChange={(e)=>setPaymentNotes(e.target.value)} placeholder="Opcional"/></div><DialogFooter><Button variant="outline" onClick={closeDialog}>Cancelar</Button><Button onClick={savePayment} disabled={busy || Number(paymentAmount)<=0 || !paymentDate || !paymentReference.trim() || !paymentProofChecked}>{busy?'Registrando…':'Registrar pago efectuado'}</Button></DialogFooter></DialogContent></Dialog>

    <Dialog open={dialogMode==='reconcile'} onOpenChange={(open)=>{ if(!open) closeDialog(); }}><DialogContent><DialogHeader><DialogTitle>Conciliar pago</DialogTitle><DialogDescription>Confirma el movimiento contra evidencia bancaria o contable. Esta acción no vuelve a reconocer gasto.</DialogDescription></DialogHeader><div className="space-y-2"><Label>Referencia de conciliación</Label><Input value={reconciliationReference} onChange={(e)=>setReconciliationReference(e.target.value)} placeholder="Referencia bancaria o contable"/></div><div className="space-y-2"><Label>Notas de conciliación</Label><Textarea value={reconciliationNotes} onChange={(e)=>setReconciliationNotes(e.target.value)} placeholder="Opcional"/></div><DialogFooter><Button variant="outline" onClick={closeDialog}>Cancelar</Button><Button onClick={saveReconciliation} disabled={busy || !reconciliationReference.trim()}>{busy?'Conciliando…':'Confirmar conciliación'}</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}

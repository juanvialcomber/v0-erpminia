import {ShieldCheck} from 'lucide-react';
import type {InvoiceDecision,TreasuryDecision} from '@/lib/finance/native-invoice-decision.mjs';

const clp=(value:string)=>'$ '+BigInt(value).toLocaleString('es-CL');
export function MotilInvoiceDecisionCard({operational,treasury}:{operational:InvoiceDecision;treasury?:TreasuryDecision}){
  const action=treasury&&treasury.key!=='not_applicable'?treasury:operational.decision;
  const evidence=operational.evidence;
  const order=operational.orderNumber?.trim();
  const orderLabel=order?(/^OC(?:[^a-z]|$)/i.test(order)?order:'OC '+order):'OC vinculada · número no verificado';
  return <section aria-label="Ficha de decisión" className="space-y-4 rounded-lg bg-muted/55 p-4 sm:p-5">
    <div className="flex flex-wrap justify-between gap-3">
      <div><p className="text-xs font-medium text-muted-foreground">MOTIL · Factura exacta</p>
        <h2 className="mt-1 break-words font-heading text-2xl font-light">Factura {operational.invoiceNumber}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{orderLabel}</p>
      </div>
      <p className="inline-flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck aria-hidden="true" className="size-4"/> {treasury?'Resumen de evidencia':'Solo consulta'}</p>
    </div>
    <div className="rounded-md bg-background/70 p-4">
      <p className="text-xs text-muted-foreground">Siguiente paso · {action.owner}</p>
      <p className="mt-1 font-semibold">{action.label}</p>
      <p className="mt-1 text-sm text-muted-foreground">{action.detail}</p>
    </div>
    <dl className="grid gap-2 sm:grid-cols-3">
      <div className="rounded-md bg-background/45 p-3"><dt className="text-xs text-muted-foreground">Contraste de recepción y factura</dt>
        <dd className="mt-1 text-sm">{evidence.lines===null?'Sin contraste verificable':`${evidence.matched} de ${evidence.lines} líneas coinciden · ${evidence.pending} pendientes de recepción`}</dd>
      </div>
      <div className="rounded-md bg-background/45 p-3"><dt className="text-xs text-muted-foreground">Excepciones abiertas</dt><dd className="mt-1 text-sm">{evidence.openExceptions}</dd></div>
      <div className="rounded-md bg-background/45 p-3"><dt className="text-xs text-muted-foreground">Aprobación de Compras</dt><dd className="mt-1 text-sm">
        {evidence.approval==='matched'?'Por coincidencia':evidence.approval==='accepted_exception'?'Con excepción aceptada':'Sin aprobación verificada'}
      </dd></div>
    </dl>
    {treasury?.amounts?<dl aria-label="Obligación y movimientos en CLP" className="grid gap-2 rounded-md bg-background/55 p-3 text-sm sm:grid-cols-3">
      <div><dt className="text-xs text-muted-foreground">Obligación aprobada · CLP</dt><dd className="font-medium tabular-nums">{clp(treasury.amounts.approved)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Pago registrado · CLP</dt><dd className="font-medium tabular-nums">{clp(treasury.amounts.paid)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Saldo registrado · CLP</dt><dd className="font-medium tabular-nums">{clp(treasury.amounts.outstanding)}</dd></div>
    </dl>:treasury&&<p className="text-xs text-muted-foreground">No se muestran montos sin un saldo verificable en CLP. Esta ficha no convierte otras monedas.</p>}
  </section>;
}

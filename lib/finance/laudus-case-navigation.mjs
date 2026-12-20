import {isLaudusOrderId} from './laudus-order-trace.mjs';
import {readReconciliationScope,reconciliationScopeSearch} from '../project-control/reconciliation-view-scope.mjs';

const originRoute='/dashboard/finanzas/conciliacion-proyectos';
export function financeLaudusCaseHref(kind, internalId, search) {
  if (!['invoice','order'].includes(kind)||!isLaudusOrderId(internalId)) return null;
  const query=new URLSearchParams({[kind==='invoice'?'facturaId':'laudusId']:internalId});
  const scope=readReconciliationScope(search,'');
  if (scope.period) {
    query.set('volverPeriodo',scope.period);
    query.set('volverFuente',kind);
    if (scope.project) query.set('volverProyecto',scope.project);
    if (scope.filter!=='all') query.set('volverEstado',scope.filter);
  }
  return '/dashboard/finanzas/compras?'+query+'#consulta-laudus';
}

export function financeConciliationReturnHref(search) {
  const source=new URLSearchParams(search);
  const args=new URLSearchParams({
    period:source.get('volverPeriodo')??'',
    fuente:source.get('volverFuente')??'',
    project:source.get('volverProyecto')??'',
    estado:source.get('volverEstado')??'',
  });
  const scope=readReconciliationScope(args,'');
  if (!scope.period||!['invoice','order'].includes(scope.source)) return null;
  return originRoute+'?'+reconciliationScopeSearch('',scope);
}

export function focusLaudusInvoice(invoices, invoiceId) {
  if (!isLaudusOrderId(invoiceId)) return {state:'all',selected:null,others:invoices};
  const matches=invoices.filter(invoice=>invoice.id===invoiceId);
  if (matches.length!==1) return {state:matches.length===0?'missing':'ambiguous',selected:null,others:invoices.filter(invoice=>invoice.id!==invoiceId)};
  return {state:'found',selected:matches[0],others:invoices.filter(invoice=>invoice.id!==invoiceId)};
}

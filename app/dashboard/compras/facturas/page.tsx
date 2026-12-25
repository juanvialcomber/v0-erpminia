import Link from 'next/link';
import { ProgressiveInvoiceWorkflow } from '@/components/procurement/progressive-invoice-workflow';
import { uuid } from '@/lib/bodega/voucher-input.mjs';

export default async function SupplierInvoicesPage({searchParams}:{
  searchParams:Promise<{facturaMotil?:string|string[]}>;
}) {
  const {facturaMotil}=await searchParams;
  if(facturaMotil!==undefined&&(typeof facturaMotil!=='string'||!uuid(facturaMotil)))
    return <section className="space-y-3"><h1 className="text-xl font-semibold">Factura MOTIL inválida</h1><p>No se buscó por folio ni se abrió otra factura.</p><Link className="underline" href="/dashboard/finanzas/pagos#acciones-motil">Volver a acciones MOTIL</Link></section>;
  const focus=typeof facturaMotil==='string'?facturaMotil.toLowerCase():undefined;
  return <ProgressiveInvoiceWorkflow key={focus??'all'} invoiceFocus={focus}/>;
}

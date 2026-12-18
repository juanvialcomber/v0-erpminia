import {NativeInvoiceDossierPage} from '@/components/dashboard/native-invoice-dossier-page';
import {uuid} from '@/lib/bodega/voucher-input.mjs';
import {StatePanel} from '@/components/ui/state-panel';

export default async function InvoiceDossierPage({params}:{params:Promise<{invoiceId:string}>}) {
  const {invoiceId}=await params;
  if(!uuid(invoiceId))return <StatePanel tone="warning" title="Identificador de factura MOTIL inválido" description="No se abrió otro expediente." />;
  return <NativeInvoiceDossierPage invoiceId={invoiceId.toLowerCase()}/>;
}

'use client';

import { useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { purchaseEvidenceRequest, type PurchaseEvidenceKind } from '@/lib/finance/purchase-evidence-request.mjs';

type Props=Omit<Parameters<typeof purchaseEvidenceRequest>[0],'kind'>;
export function PurchaseEvidenceRequest(props:Props) {
  const [kind,setKind]=useState<PurchaseEvidenceKind>('unspecified');
  const [status,setStatus]=useState('');
  const textarea=useRef<HTMLTextAreaElement>(null);
  const request=purchaseEvidenceRequest({...props,kind});
  async function copy(){
    try {
      await navigator.clipboard.writeText(request);
      setStatus('Solicitud copiada. No se envió ningún mensaje.');
    } catch {
      textarea.current?.focus();
      textarea.current?.select();
      setStatus('No se pudo copiar automáticamente. El texto está seleccionado para copiarlo.');
    }
  }
  return <details className="rounded-lg bg-card p-3">
    <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary">Preparar solicitud de respaldo</summary>
    <div className="mt-3 space-y-3">
      <p className="text-xs text-muted-foreground">Para materiales, pide la recepción de Bodega. Para servicios, pide la conformidad del área solicitante. MOTIL no envía la solicitud.</p>
      <label className="grid gap-1 text-xs font-medium">Tipo de respaldo
        <select className="min-h-10 rounded-md bg-muted/70 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary" value={kind} onChange={e=>{setKind(e.target.value as PurchaseEvidenceKind);setStatus('')}}>
          <option value="unspecified">Por confirmar</option>
          <option value="materials">Recepción de materiales</option>
          <option value="service">Conformidad del servicio</option>
        </select>
      </label>
      <label className="grid gap-1 text-xs font-medium">Texto para compartir
        <textarea ref={textarea} readOnly value={request} rows={8} className="w-full resize-y rounded-md bg-muted/65 p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"/>
      </label>
      <Button type="button" variant="outline" className="min-h-11" onClick={()=>void copy()}><Copy aria-hidden="true"/>Copiar solicitud</Button>
      <p role="status" className="text-xs text-muted-foreground">{status}</p>
    </div>
  </details>;
}

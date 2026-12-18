'use client';

import {useRef,useState,type FormEvent} from 'react';
import {Landmark} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {InvoiceReconciliationMovement} from '@/lib/finance/invoice-reconciliation-action.mjs';

const money=new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0});
const date=new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeZone:'UTC'});

export function InvoiceReconciliationAction({invoiceId,payments,onSaved}:{invoiceId:string;payments:InvoiceReconciliationMovement[];onSaved:()=>void}){
  const [selected,setSelected]=useState<string|null>(null);
  const [reference,setReference]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<{tone:'success'|'error';text:string}|null>(null);
  const inFlight=useRef(false);
  const movement=payments.find(item=>item.id===selected);
  const amount=(item:InvoiceReconciliationMovement)=>money.format(BigInt(item.amountClp));
  const day=(item:InvoiceReconciliationMovement)=>date.format(new Date(item.date+'T12:00:00Z'));
  if(!payments.length&&!notice)return null;
  function reset(){setSelected(null);setReference('');setConfirmed(false);}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(inFlight.current||!movement||!confirmed||!reference.trim())return;
    inFlight.current=true;setBusy(true);setNotice(null);
    try{
      const response=await fetch('/api/finance/payables/invoice-dossier?invoiceId='+encodeURIComponent(invoiceId),{
        method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({paymentId:movement.id,bankReference:reference.trim(),confirmed:true}),
      });
      const payload=await response.json().catch(()=>null);
      if(!response.ok||payload?.reconciled!==true){
        setNotice({tone:'error',text:payload?.error??'No se pudo confirmar la conciliación. Actualiza antes de reintentar.'});
        onSaved();
        return;
      }
      reset();
      setNotice({tone:'success',text:'Movimiento conciliado. No se registró ni ejecutó otro pago.'});
      onSaved();
    }catch{setNotice({tone:'error',text:'No se pudo confirmar la conciliación. Actualiza antes de reintentar.'});}
    finally{setBusy(false);inFlight.current=false;}
  }
  return <section aria-labelledby="invoice-reconciliation-heading" className="space-y-3 rounded-lg bg-card p-4 sm:p-5">
    <h2 id="invoice-reconciliation-heading" className="flex items-center gap-2 font-heading text-lg font-light"><Landmark aria-hidden="true" className="size-4"/> Conciliar un pago ya registrado</h2>
    <p className="text-sm text-muted-foreground">MOTIL muestra solo movimientos de esta factura. Contrasta cada uno con el respaldo bancario o contable. Conciliar no mueve dinero.</p>
    {notice&&<p role={notice.tone==='error'?'alert':'status'} className="rounded-md bg-muted/70 p-3 text-sm">{notice.text}</p>}
    {payments.length>0&&<ul className="space-y-2">{payments.map(item=><li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/55 p-3">
      <p className="text-sm"><span className="font-medium tabular-nums">{amount(item)} CLP</span><span className="ml-2 text-muted-foreground">· {day(item)}</span></p>
      <Button type="button" size="sm" variant="ghost" aria-label={'Cotejar '+amount(item)+' del '+day(item)} disabled={busy||selected===item.id}
        onClick={()=>{setSelected(item.id);setReference('');setConfirmed(false);setNotice(null);}}>Cotejar movimiento</Button>
    </li>)}</ul>}
    {movement&&<form aria-label="Confirmar movimiento seleccionado" className="space-y-3 rounded-md bg-muted/55 p-3" onSubmit={submit}>
      <p className="text-sm font-medium">Movimiento seleccionado: {amount(movement)} CLP · {day(movement)}</p>
      <label className="grid gap-1 text-sm">Referencia bancaria o contable
        <input value={reference} onChange={event=>setReference(event.target.value)} required maxLength={240}
          className="min-h-11 w-full rounded-md bg-background px-3" autoComplete="off" disabled={busy}/>
      </label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmed}
        onChange={event=>setConfirmed(event.target.checked)} required disabled={busy}/> Confirmo que cotejé este movimiento con su respaldo.</label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy||!confirmed||!reference.trim()}>{busy?'Conciliando…':'Confirmar conciliación'}</Button>
        <Button type="button" variant="ghost" onClick={reset} disabled={busy}>Cancelar</Button>
      </div>
    </form>}
  </section>;
}

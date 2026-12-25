'use client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function ReceiptPreviewRecovery({intent,busy,storageError,onRetry}:{intent:any,busy:boolean,storageError:string|null,onRetry:()=>void}){
 if(storageError)return <div role="alert" className="rounded-md border border-destructive/30 p-3 text-sm">{storageError}</div>;
 if(!intent)return null;
 return <div role="status" className="rounded-md border bg-muted/40 p-3 text-sm space-y-2">
   <p className="font-medium">Recepción pendiente de confirmar</p>
   <p>OC {intent.orderLabel} · Bodega {intent.payload.warehouseCode}. Se conservaron sus cantidades, lote e identificador; no envíes una nueva recepción hasta comprobarla.</p>
   <p className="text-xs break-all text-muted-foreground">Identificador para conciliación: {intent.payload.requestId}</p>
   <Button type="button" variant="outline" disabled={busy} onClick={onRetry}>{busy?'Comprobando…':'Comprobar la misma recepción'}</Button>
 </div>;
}
export function ReceiptPreviewWarehouse({value,options,disabled,onChange}:{value:string,options:Array<{id:string,code:string,name?:string|null}>,disabled:boolean,onChange:(value:string)=>void}){
 return <div className="space-y-1">
  <Label>Bodega de recepción</Label>
  <select aria-label="Bodega de recepción" value={value} disabled={disabled} className="w-full rounded-md border bg-background p-2 text-sm" onChange={e=>onChange(e.target.value)}>
    <option value="">Selecciona una bodega activa</option>
    {options.map(w=><option key={w.id} value={w.code}>{w.code} · {w.name||'Bodega'}</option>)}
  </select>
  {!value&&<p className="text-xs text-muted-foreground">Selecciona la ubicación física real; no hay una bodega predeterminada.</p>}
  {!options.length&&<p className="text-xs text-destructive">No existe una bodega activa disponible para recibir.</p>}
 </div>;
}
export function ReceiptPreviewBatch({batch,expiry,disabled,onBatch,onExpiry}:{batch:string,expiry:string,disabled:boolean,onBatch:(value:string)=>void,onExpiry:(value:string)=>void}){
 return <div className="mt-2 grid gap-2 sm:grid-cols-2">
  <div><Label>Lote (si corresponde)</Label><Input value={batch} disabled={disabled} placeholder="Lote informado" onChange={e=>onBatch(e.target.value)}/></div>
  <div><Label>Vencimiento (si corresponde)</Label><Input type="date" value={expiry} disabled={disabled} onChange={e=>onExpiry(e.target.value)}/></div>
 </div>;
}

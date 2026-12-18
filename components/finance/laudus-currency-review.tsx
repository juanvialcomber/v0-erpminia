'use client';

import {useState,type FormEvent} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {financeRadarHref} from '@/lib/intelligence/finance-review-radar.mjs';

type Row={id:string;folio:string|null;supplier:string|null;issued:string|null;invoiceTotal:string|null;outstanding:string;version:string|null;reviewedAt:string|null;reference:string|null};
type Page={total:number;page:number;pageSize:number;canConfirm:boolean;rows:Row[]};
const endpoint='/api/finance/laudus-currency';
async function fetcher(url:string):Promise<Page>{
  const response=await fetch(url,{cache:'no-store',credentials:'include'});
  const payload=await response.json();
  if(!response.ok)throw new Error(payload.error||'No se pudo consultar la bandeja.');
  return payload;
}
export function LaudusCurrencyReview(){
  const [page,setPage]=useState(1),[selected,setSelected]=useState<Row|null>(null),[reference,setReference]=useState('');
  const [supplierRut,setSupplierRut]=useState('');
  const [checked,setChecked]=useState(false),[saving,setSaving]=useState(false),[notice,setNotice]=useState(''),[failure,setFailure]=useState('');
  const {data,error,isLoading,mutate}=useSWR(endpoint+'?page='+page,fetcher,{revalidateOnFocus:false});
  function choose(row:Row|null){setSelected(row);setReference('');setSupplierRut('');setChecked(false);setFailure('');setNotice('');}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected?.version||!checked||reference.trim().length<5||saving)return;
    setSaving(true);setFailure('');setNotice('');
    try{
      const response=await fetch(endpoint,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:selected.id,version:selected.version,currency:'CLP',checkedOriginal:true,reference:reference.trim(),supplierRut:supplierRut.trim()})});
      const payload=await response.json();
      if(!response.ok||payload.ok!==true)throw new Error(payload.error||'No se pudo confirmar la moneda.');
      choose(null);
      setNotice('CLP confirmado en MOTIL. Laudus y el estado de pago no cambiaron.');
      await mutate();
    }catch(e){setFailure(e instanceof Error?e.message:'No se pudo guardar.');}
    finally{setSaving(false);}
  }
  return <section id="moneda-laudus" className="scroll-mt-20 space-y-3 rounded-lg bg-muted/35 p-4" aria-labelledby="moneda-laudus-titulo">
    <div>
      <p className="text-xs font-semibold text-destructive">Inconsistencias graves de Laudus</p>
      <h2 id="moneda-laudus-titulo" className="font-semibold">Facturas con saldo y sin moneda en Laudus</h2>
      <p className="text-sm text-muted-foreground">Confirma CLP sólo si figura en el documento original. El saldo queda en pesos en el radar de MOTIL, sin conversión, cambio en Laudus ni autorización de pago.</p>
    </div>
    {notice&&<p role="status" className="text-sm font-medium">{notice}</p>}
    {isLoading&&<p className="text-sm">Consultando facturas…</p>}
    {error&&<p className="text-sm text-destructive" role="alert">No se pudo consultar la bandeja. <Button type="button" variant="ghost" size="sm" onClick={()=>void mutate()}>Reintentar</Button></p>}
    {!error&&data&&<>
      <p className="text-sm"><strong>{data.total}</strong> en el origen, incluidas las que Finanzas ya confirmó en MOTIL.</p>
      <ul className="space-y-2">{data.rows.map(row=>{
        const href=financeRadarHref(row.id);
        return <li key={row.id} className="space-y-2 rounded-md bg-card p-3 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="font-medium">Factura {row.folio??'sin folio'} · {row.supplier?.trim()||'Proveedor sin nombre en Laudus'}</p>
              <p className="text-xs text-muted-foreground">ID Laudus {row.id}{row.issued?' · '+row.issued:''}</p>
              <p className="text-xs">{row.reviewedAt?'CLP confirmado en MOTIL':'Importe de origen sin moneda'}: {row.outstanding}{row.reviewedAt?' CLP':''}</p>
              {row.invoiceTotal&&<p className="text-xs text-muted-foreground">Total del documento en Laudus: {row.invoiceTotal}</p>}
              {row.reference&&<p className="break-words text-xs text-muted-foreground">Respaldo registrado: {row.reference}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {href&&<Link className="text-xs underline" href={href}>Ver ficha</Link>}
              {data.canConfirm&&!row.reviewedAt&&row.version&&<Button type="button" size="sm" variant="outline" disabled={saving} onClick={()=>choose(row)}>Revisar CLP</Button>}
              {data.canConfirm&&!row.reviewedAt&&!row.version&&<span className="text-xs text-muted-foreground">Faltan datos para verificar esta factura</span>}
            </div>
          </div>
          {selected?.id===row.id&&<form onSubmit={submit} className="space-y-2 rounded-md bg-muted/40 p-3">
            <label className="block text-sm font-medium">Referencia del documento original
              <input className="mt-1 block w-full rounded-md bg-background px-3 py-2 text-sm" required minLength={5} maxLength={240} value={reference} onChange={e=>setReference(e.target.value)} placeholder="Folio y referencia del PDF o DTE"/>
            </label>
            {!row.supplier?.trim()&&<label className="block text-sm font-medium">RUT del proveedor en el original
              <input className="mt-1 block w-full rounded-md bg-background px-3 py-2 text-sm" required maxLength={16} value={supplierRut} onChange={e=>setSupplierRut(e.target.value)} placeholder="RUT según el documento"/>
            </label>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>Verifiqué que el folio, fecha y total coinciden y que el original indica CLP.</label>
            {failure&&<p role="alert" className="text-xs text-destructive">{failure}</p>}
            <div className="flex gap-2"><Button size="sm" type="submit" disabled={!checked||reference.trim().length<5||(!row.supplier?.trim()&&!supplierRut.trim())||saving}>{saving?'Guardando…':'Confirmar CLP en MOTIL'}</Button>
              <Button size="sm" variant="ghost" type="button" disabled={saving} onClick={()=>choose(null)}>Cancelar</Button></div>
          </form>}
        </li>;
      })}</ul>
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" type="button" variant="ghost" disabled={page===1||saving} onClick={()=>{choose(null);setPage(page-1);}}>Anterior</Button>
        <span className="text-xs">Página {page} de {Math.max(1,Math.ceil(data.total/data.pageSize))}</span>
        <Button size="sm" type="button" variant="ghost" disabled={page*data.pageSize>=data.total||saving} onClick={()=>{choose(null);setPage(page+1);}}>Siguiente</Button>
      </div>
    </>}
  </section>;
}

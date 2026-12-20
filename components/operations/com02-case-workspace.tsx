'use client';

import {useState} from 'react';
import Link from 'next/link';
import {Com02PilotReview} from '@/components/bodega/com02-pilot-review';
import {Com02ReceiptReview} from '@/components/procurement/com02-receipt-review';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {useModuleAccess} from '@/hooks/use-module-access';
import {com02CaseHref,com02CaseReferences,type Com02CaseReferences} from '@/lib/procurement/com02-case-reference.mjs';

type Props={initial:Com02CaseReferences;invalidReference:boolean;embedded?:boolean};
type SourceAccess={canWarehouse:boolean;canPurchasing:boolean;cacheScope:string};

export function Com02CaseWorkspace(props:Props) {
  const access=useModuleAccess();
  const canWarehouse=access.canView('bodega_inventario');
  const canPurchasing=access.canView('fin_compras');
  const scope=[access.organizationId,access.userId].join(':');
  return <section aria-labelledby="com02-case-title" className="max-w-6xl space-y-4">
    {!props.embedded && <header className="space-y-1">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">COM-02 · Bodega Central y Compras</p>
      <h1 id="com02-case-title" className="text-2xl font-semibold">Revisar un caso del piloto</h1>
      <p className="text-sm text-muted-foreground">Consulta el vale y la OC en la misma pantalla. Verlos juntos no demuestra que el retiro corresponda a esa recepción.</p>
    </header>}
    {access.isLoading ? <p role="status">Comprobando tus permisos…</p> : !access.ready||!access.userId||!access.organizationId ? <p role="status">No se pudieron comprobar tus permisos.</p>
      : !canWarehouse&&!canPurchasing ? <p>No tienes acceso a Bodega ni a Compras.</p>
      : <CaseReview key={scope} {...props} canWarehouse={canWarehouse} canPurchasing={canPurchasing} cacheScope={scope}/>}
  </section>;
}

function CaseReview({initial,invalidReference,canWarehouse,canPurchasing,cacheScope}:Props&SourceAccess) {
  const [folio,setFolio]=useState(initial.folio??'');
  const [oc,setOc]=useState(initial.oc??'');
  const [submitted,setSubmitted]=useState<Com02CaseReferences|null>(null);
  const [revision,setRevision]=useState(0);
  const [validation,setValidation]=useState(invalidReference?'Alguna referencia del enlace no era válida. Revisa los campos.':'');
  const [share,setShare]=useState<{link:string;copied:boolean}|null>(null);
  function resetRead() {
    setSubmitted(null);
    setValidation('');
    setShare(null);
  }
  async function copyReferences() {
    if (!submitted) return;
    const link=new URL(com02CaseHref(submitted.folio,submitted.oc),window.location.origin).href;
    // The selectable field is also a fallback when the clipboard is unavailable.
    setShare({link,copied:false});
    try {
      await navigator.clipboard.writeText(link);
      setShare(current=>current?.link===link?{link,copied:true}:current);
    } catch { /* the visible field remains selectable */ }
  }

  return <>
    <form className="space-y-3 rounded-xl bg-muted/45 p-4 sm:p-5" onSubmit={event=>{
      event.preventDefault();
      const refs=com02CaseReferences(folio,oc);
      if ((folio.trim()&&!refs.folio)||(oc.trim()&&!refs.oc)) {
        setValidation('Revisa el formato del folio y el número exacto de OC.');
        return;
      }
      if (!(refs.folio&&canWarehouse)&&!(refs.oc&&canPurchasing)) {
        setValidation('Ingresa al menos una referencia del módulo que puedes consultar.');
        return;
      }
      setValidation('');
      setShare(null);
      setRevision(value=>value+1);
      setSubmitted(refs);
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="com02-case-folio">Folio del vale de Bodega</Label>
          <Input id="com02-case-folio" maxLength={22} placeholder="VC-…" value={folio}
            onChange={event=>{setFolio(event.target.value);resetRead();}}/></div>
        <div className="space-y-2"><Label htmlFor="com02-case-oc">Número exacto de OC MOTIL</Label>
          <Input id="com02-case-oc" maxLength={50} value={oc}
            onChange={event=>{setOc(event.target.value);resetRead();}}/></div>
      </div>
      {validation && <p role="alert" className="text-sm text-destructive">{validation}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Consultar referencias</Button>
        {submitted && <Button type="button" variant="outline" onClick={copyReferences}>Copiar enlace de revisión</Button>}
      </div>
      {share && <div className="space-y-2">
        <Label htmlFor="com02-case-share">Enlace de revisión</Label>
        <Input id="com02-case-share" value={share.link} readOnly onFocus={event=>event.target.select()}/>
        <p role="status" className="text-xs text-muted-foreground">{share.copied?'Enlace copiado.':'Puedes copiar el enlace desde el campo.'} Solo incluye tus referencias; no comparte registros ni concede acceso.</p>
      </div>}
    </form>
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {canWarehouse ? <Com02PilotReview key={'folio-'+revision} caseReference={submitted?.folio??null} cacheScope={cacheScope}/>
        : <section className="space-y-2 rounded-xl bg-muted/45 p-4"><h2 className="font-semibold">Vale de Bodega</h2><p className="text-sm text-muted-foreground">Tu perfil no tiene acceso a Bodega en esta vista.</p></section>}
      {canPurchasing ? <Com02ReceiptReview key={'oc-'+revision} caseReference={submitted?.oc??null} cacheScope={cacheScope}/>
        : <section className="space-y-2 rounded-xl bg-muted/45 p-4"><h2 className="font-semibold">Recepción de Compras</h2><p className="text-sm text-muted-foreground">Tu perfil no tiene acceso a Compras.</p></section>}
    </div>
    <p className="text-sm text-muted-foreground">Para validar el retiro, confirma con el equipo la línea de recepción, la línea de vale, el movimiento publicado y la asignación a la misma OT. Esta consulta no guarda vínculos ni mueve stock.</p>
    <nav aria-label="Volver al módulo de origen" className="flex flex-wrap gap-4 text-sm">
      {canWarehouse&&<Link className="underline underline-offset-4" href="/dashboard/bodega/conciliar">Volver a Bodega</Link>}
      {canPurchasing&&<Link className="underline underline-offset-4" href="/dashboard/compras/flujo#revision-recepcion-com02">Volver a Compras</Link>}
    </nav>
  </>;
}

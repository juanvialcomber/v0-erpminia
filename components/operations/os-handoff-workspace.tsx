'use client';

import {useState} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {useModuleAccess} from '@/hooks/use-module-access';
import {OsHandoffConstancia,useOsHandoffConstancia} from '@/components/operations/os-handoff-constancia';
import {Com02CaseWorkspace} from '@/components/operations/com02-case-workspace';
import {handoffBrief,handoffNextStep,HANDOFF_PATH,type HandoffCase,type HandoffKey} from '@/lib/gerencia/os-handoff-view.mjs';

const EMPTY_REFERENCES={folio:null,oc:null};
async function readCases(url:string):Promise<{readOnly:true;cases:HandoffCase[]}> {
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
  const payload=await response.json().catch(()=>null);
  if (!response.ok||payload?.readOnly!==true||!Array.isArray(payload.cases)) {
    throw new Error(response.status===403?'No hay recorridos de traspaso disponibles para tu perfil.':'No se pudo consultar la ficha. Reintenta.');
  }
  return payload;
}

export function OsHandoffWorkspace({initial}:{initial:HandoffKey|null}) {
  const access=useModuleAccess();
  const lookup=access.ready&&access.userId&&access.organizationId
    ?['/api/gerencia/traspasos',access.userId,access.organizationId] as const:null;
  const {data,error,isLoading,isValidating,mutate}=useSWR(lookup,([url])=>readCases(url),{shouldRetryOnError:false,revalidateOnMount:true});
  const pending=access.isLoading||isLoading||isValidating;
  const cases=!pending&&!error&&lookup?data?.cases??[]:[];
  const current=initial?cases.find(c=>c.key===initial):cases[0];
  return <section aria-labelledby="traspasos-title" className="max-w-6xl space-y-5">
    <header className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">MOTIL · Puesta en marcha</p>
      <h1 id="traspasos-title" className="text-2xl font-semibold">Traspasos entre módulos</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">Dos recorridos piloto para revisar quién sigue, qué respaldo necesita y dónde está el registro original. No se crean casos nuevos ni se copian documentos.</p>
    </header>
    {pending?<p role="status" className="text-sm">Comprobando recorridos disponibles…</p>:
      error||!lookup?<div className="space-y-2" role="status"><p className="text-sm text-muted-foreground">{error?.message??'Inicia sesión para consultar los traspasos.'}</p>
        {lookup&&<Button type="button" variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}</div>:null}
    {cases.length>0&&<nav className="flex flex-wrap gap-2" aria-label="Recorridos piloto">
      {cases.map(c=><Link aria-current={current?.key===c.key?'page':undefined}
        href={HANDOFF_PATH+'?caso='+c.key} key={c.key} prefetch={false}
        className="inline-flex min-h-11 items-center rounded-lg bg-muted/40 px-3 text-sm font-medium aria-[current=page]:bg-primary/12">
        {c.title}
      </Link>)}
    </nav>}
    {!pending&&!error&&cases.length>0&&!current&&<p className="text-sm text-muted-foreground">Este recorrido no está disponible para tu perfil. Selecciona uno de los visibles.</p>}
    {current&&<HandoffCaseFile key={current.key} model={current} scope={String(access.userId)+':'+String(access.organizationId)}/>}
  </section>;
}

function HandoffCaseFile({model,scope}:{model:HandoffCase;scope:string}) {
  const [compare,setCompare]=useState(false);
  const [copiedBrief,setCopiedBrief]=useState<string|null>(null);
  const [draft,setDraft]=useState(false);
  const constancia=useOsHandoffConstancia(model.key,scope);
  const next=handoffNextStep(model,constancia);
  const brief=draft?handoffBrief(model,next):'';
  return <article aria-labelledby="traspasos-case-title" className="space-y-4 rounded-xl bg-card p-4 sm:p-5">
    <header className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{model.chain}</p>
      <h2 className="text-xl font-semibold" id="traspasos-case-title">{model.title}</h2>
      <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{next.status}</p>
    </header>
    <section className="space-y-1 rounded-lg bg-muted/45 p-3" aria-label={next.label}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{next.label}</p>
      <h3 className="font-semibold">{next.owner}</h3>
      <p className="text-sm">{next.action}</p>
    </section>
    <ol className="grid gap-3 lg:grid-cols-3" aria-label="Etapas del traspaso">
      {model.stages.map(stage=><li className="space-y-2 rounded-lg bg-muted/35 p-3" key={stage.area}>
        <p className="text-xs font-medium text-muted-foreground">{stage.area}</p>
        <h3 className="font-semibold">{stage.title}</h3>
        <p className="text-sm">{stage.proof}</p>
        {stage.link?<Link prefetch={false} href={stage.link.href} className="inline-flex min-h-9 items-center text-sm font-medium underline underline-offset-4">{stage.link.label}</Link>
          :<p className="text-xs text-muted-foreground">Abre el respaldo el área con acceso.</p>}
      </li>)}
    </ol>
    <div className="space-y-1 rounded-lg bg-muted/45 p-3">
      <h3 className="font-semibold">Qué se debe verificar para cerrar</h3>
      <p className="text-sm">{model.closeProof}</p>
      <p className="text-xs text-muted-foreground">Esta ficha no confirma recepción, autoriza pagos ni cierra la Gantt.</p>
    </div>
    <OsHandoffConstancia caseKey={model.key} result={constancia}/>
    {model.canCompare&&<details className="rounded-lg bg-muted/35 p-3" onToggle={event=>{if(event.currentTarget.open)setCompare(true)}}>
      <summary className="cursor-pointer font-semibold">Consultar vale y OC en esta ficha</summary>
      <div className="mt-3">{compare&&<Com02CaseWorkspace initial={EMPTY_REFERENCES} invalidReference={false} embedded/>}</div>
    </details>}
    <details className="rounded-lg bg-muted/35 p-3" onToggle={event=>setDraft(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Preparar resumen para el siguiente responsable</summary>
      {draft&&<div className="mt-3 space-y-2">
        <label className="grid gap-1 text-sm">Resumen interno<textarea readOnly rows={8} className="w-full resize-y rounded-md bg-background p-3" value={brief} onFocus={e=>e.currentTarget.select()}/></label>
        <Button type="button" variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(brief);setCopiedBrief(brief);}catch{setCopiedBrief(null);}}}>Copiar resumen</Button>
        <p role="status" className="text-xs text-muted-foreground">{copiedBrief===brief?'Resumen copiado. No se envió ningún mensaje.':'Puedes copiar el resumen desde el campo. No se envía automáticamente.'}</p>
      </div>}
    </details>
  </article>;
}

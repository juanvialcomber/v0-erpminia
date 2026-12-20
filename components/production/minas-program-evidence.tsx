import type {DocumentedProgram} from '@/lib/production/documented-program';
import {assessMineProgramEvidence,type MineProgram,type MineProgramState} from '@/lib/production/minas-program-evidence.mjs';

type MineRow={key:string;name:string;extraction:{dailyTons:number|null;source:{file:string;sheet:string|null;row:number|null;cutoff:string|null}|null};program:MineProgram|null};
const labels:Record<MineProgramState,string>={
 no_closure:'Sin cierre seleccionado',
 unavailable:'No se pudo verificar el programa',
 missing:'Sin programa del período',
 conflict:'Versiones o respaldos en conflicto',
 period:'El período no cubre el cierre',
 received:'Recibido, pendiente de aprobación',
 line_missing:'Programa aprobado, sin partida única de la faena',
 source_missing:'Partida aprobada sin respaldo verificable',
 approved_monthly:'Programa mensual aprobado',
};
const quantity=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});

export function MinasProgramEvidence({day,mines,program}:{day:string|null;mines:MineRow[];program?:DocumentedProgram}){
 return <section className="space-y-3" aria-label="Respaldo por faena">
  <div><h3 className="text-base font-semibold">Respaldo por faena</h3>
   <p className="mt-1 text-xs text-muted-foreground">La extracción diaria y el programa mensual son fuentes distintas. Sin una programación diaria aprobada y comparable no se calcula cumplimiento.</p></div>
  <div className="grid min-w-0 gap-3 md:grid-cols-2">{mines.map(mine=>{
   const state=assessMineProgramEvidence(day,program,mine.program);
   const actual=day?mine.extraction.source:null;
   const plan=state==='approved_monthly'?mine.program:null;
   return <article key={mine.key} className="min-w-0 space-y-3 rounded-md bg-muted/35 p-4">
    <h4 className="text-sm font-semibold">{mine.name}</h4>
    <div className="min-w-0 space-y-1 text-xs">
     <p className="font-medium">Extracción del cierre {day&&<time dateTime={day}>{day}</time>}</p>
     <p>{day&&typeof mine.extraction.dailyTons==='number'&&Number.isFinite(mine.extraction.dailyTons)?quantity.format(mine.extraction.dailyTons)+' t informadas':'Sin extracción informada'}</p>
     {actual?<p className="break-words text-muted-foreground">{actual.file} · {actual.sheet??'Hoja sin identificar'} · {actual.row===null?'Fila sin identificar':'Fila '+actual.row}{actual.cutoff?' · Corte del archivo '+actual.cutoff:''}</p>:<p className="text-muted-foreground">Sin respaldo de extracción para este cierre.</p>}
    </div>
    <div className="min-w-0 space-y-1 text-xs">
     <p className="font-medium">{labels[state]}</p>
     {plan&&plan.source?<dl className="space-y-1 break-words text-muted-foreground">
      <div><dt className="inline">Código: </dt><dd className="inline">{plan.code}</dd></div>
      <div><dt className="inline">Vigencia: </dt><dd className="inline"><time dateTime={plan.periodStart}>{plan.periodStart}</time> a <time dateTime={plan.periodEnd}>{plan.periodEnd}</time></dd></div>
      <div><dt className="inline">Documento: </dt><dd className="inline">{plan.source.file} · {plan.sourceReference}</dd></div>
      <div><dt className="inline">Huella del archivo: </dt><dd className="inline font-mono" title={plan.source.sha256}>{plan.source.sha256.slice(0,12)}</dd></div>
      <div><dt className="inline">Aprobador registrado: </dt><dd className="inline">{plan.approvedBy||'Sin dato'}</dd></div>
     </dl>:null}
    </div>
   </article>;
  })}</div>
 </section>;
}

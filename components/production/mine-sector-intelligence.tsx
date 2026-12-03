'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { DocumentedProgramSummary } from '@/components/production/documented-program';
import type { DocumentedProgram } from '@/lib/production/documented-program';
import { Activity, AlertTriangle, Beaker, CalendarDays, CheckCircle2, Clock3, Drill, Factory, Layers3, MapPinned, Target, Truck } from 'lucide-react';
import { StatePanel } from '@/components/ui/state-panel';
import { WhatsappOperationalUpdates } from '@/components/production/whatsapp-operational-updates';

type Attention='alert'|'watch'|'ok'|'no_comparison';
type MineRow={key:string;mineName:string;actualTons:number;movements:number;plannedTons:number;expectedTonsToCutoff:number;plannedGradePct:number|null;observedVsExpectedPct:number|null;gapTons:number|null;attention:Attention};
type SectorRow={key:string;mineName:string;sectorName:string;actualTons:number;movements:number;drillingMetersHistorical:number;drillingReportsHistorical:number;drillingHoles:number;drillingReconciliationPct:number|null;plannedAdvanceM:number;plannedDrillingM:number};
type SectorReported={key:string;mine:string;sector:string;section:string|null;actual:number|null;expected:number|null;target:number|null;gap:number|null;compliance:number|null;sheet:string;row:number;source:string|null;unit:string};
type Data={receivedProgram?:DocumentedProgram;sectorReported?:SectorReported[];periodStart:string|null;dataThrough:string|null;plantThrough:string|null;transportThrough:string|null;mineSourceCutoff?:string|null;plan:any;planBaseline?:{status:'current'|'no_current_plan';latestTaggedPlan:null|{planCode:string;periodStart:string;periodEnd:string;status:string}};freshness?:{asOf:string;operationalCutoff:string|null;extraction:{through:string|null;lagDays:number|null;ageDays:number|null};transport:{through:string|null;lagDays:number|null;ageDays:number|null};plant:{through:string|null;lagDays:number|null;ageDays:number|null}};mines:MineRow[];sectors:SectorRow[];sourceCoverage:{transportPlanFraction:number;elapsedTransportDays:number;totalPlanDays:number;policy:string};attention:{alert:number;watch:number;ok:number;noComparison:number};plantContext:null|{scope:string;treatedTons:number;avgHeadGradePct:number|null;avgRecoveryPct:number|null;shifts:number;assayed:number;assayCoveragePct:number;note:string};drillingFreshness:any;semantics:{transport:string;plan:string;drilling:string;plant:string}};
type ExecutiveException={key:string;severity:'critical'|'warning'|'info';title:string;evidence:string;action:string;owner:string;status:'ACTIONABLE'|'HOLD';closeWhen:string};
const fetcher=async(url:string)=>{const r=await fetch(url,{credentials:'include'});const j=await r.json();if(!r.ok)throw new Error(j.error||'Error');return j;};
const n=(v:number,d=0)=>v.toLocaleString('es-CL',{maximumFractionDigits:d});
const pct=(v:number|null|undefined,d=1)=>v===null||v===undefined?'—':`${n(v,d)}%`;
const date=(v:string|null|undefined)=>v?new Intl.DateTimeFormat('es-CL',{dateStyle:'medium'}).format(new Date(`${v}T12:00:00`)):'N/D';
const dayDiff=(later:string|null|undefined,earlier:string|null|undefined)=>{
  if(!later||!earlier)return null;
  return Math.round((new Date(`${later}T12:00:00Z`).getTime()-new Date(`${earlier}T12:00:00Z`).getTime())/86400000);
};

export function MineSectorIntelligence(){
  const {data,error,isLoading}=useSWR<Data>('/api/produccion/inteligencia',fetcher);
  const [selected,setSelected]=useState('');
  const row=useMemo(()=>data?.sectors.find(x=>x.key===selected)||data?.sectors[0]||null,[data,selected]);
  const sectorMeasureLabel='Transporte con detalle registrado';
  const sectorTableLabel='Transporte detallado t';
  const executiveExceptions=useMemo<ExecutiveException[]>(()=>{
    if(!data)return [];
    const items:ExecutiveException[]=[];
    if(data.planBaseline?.status==='no_current_plan'){
      const latest=data.planBaseline.latestTaggedPlan;
      items.push({
        key:'no-current-plan',
        severity:'critical',
        title:'No existe plan mensual vigente para el corte histórico',
        evidence:latest?`El último plan marcado active es ${latest.planCode}, válido ${date(latest.periodStart)} → ${date(latest.periodEnd)}; el corte operacional es ${date(data.dataThrough)}.`:'No existe un plan mensual disponible para el corte operacional.',
        action:data.receivedProgram?.state==='received'?'El programa del mes actual ya está recibido; validar su vigencia sin compararlo con este corte histórico.':'Validar el plan del corte antes de usar comparaciones sectoriales de plan.',
        owner:'JEFE ING. PLA MINA',
        status:'ACTIONABLE',
        closeWhen:'Existe un plan cuyo período contiene el corte operacional.',
      });
    }
    for(const source of [
      {key:'extraction',label:'Extracción canónica',value:data.freshness?.extraction},
      {key:'transport',label:'Transporte detallado',value:data.freshness?.transport},
      {key:'plant',label:'Planta',value:data.freshness?.plant},
    ]){
      if(source.value?.ageDays==null||source.value.ageDays<=7)continue;
      items.push({
        key:`freshness-${source.key}`,
        severity:'warning',
        title:`${source.label}: fuente atrasada`,
        evidence:`Último dato ${date(source.value.through)}; fecha de control ${date(data.freshness?.asOf)}; antigüedad ${source.value.ageDays} días.`,
        action:`Actualizar ${source.label.toLocaleLowerCase('es-CL')} antes de usarlo como evidencia actual.`,
        owner:source.key==='extraction'?'JEFE ING. PLA MINA':'Gerente de Operaciones',
        status:'ACTIONABLE',
        closeWhen:`La fuente ${source.label.toLocaleLowerCase('es-CL')} queda dentro de la ventana de frescura operacional.`,
      });
    }
    for(const mine of data.mines){
      if(mine.attention!=='alert'&&mine.attention!=='watch')continue;
      const deficit=mine.gapTons==null?null:Math.max(0,-mine.gapTons);
      const extractionStale=(data.freshness?.extraction.ageDays??0)>7;
      items.push({
        key:`mine-${mine.key}`,
        severity:mine.attention==='alert'?'critical':'warning',
        title:`${mine.mineName}: ${mine.attention==='alert'?'bajo ritmo':'ritmo en vigilancia'}`,
        evidence:`${n(mine.actualTons,1)} t observadas vs ${n(mine.expectedTonsToCutoff,1)} t esperadas al corte (${pct(mine.observedVsExpectedPct)})${deficit==null?'':`. Déficit ${n(deficit,1)} t`}.`,
        action:extractionStale?'Esperar actualización de extracción canónica antes de actuar sobre la desviación.':'Revisar extracción y restricciones operacionales antes del próximo cierre.',
        owner:mine.mineName.toLocaleLowerCase('es-CL').includes('don jaime')?'JEFE MINA DON JAIME':mine.mineName.toLocaleLowerCase('es-CL').includes('peumo')?'JEFE MINA PEUMO':'Gerente de Operaciones',
        status:extractionStale?'HOLD':'ACTIONABLE',
        closeWhen:'La fuente está vigente y la desviación deja de requerir atención, o existe evidencia revisada que explica y acepta la brecha.',
      });
    }
    const drillingLag=dayDiff(data.dataThrough,data.drillingFreshness?.max_date||null);
    if(drillingLag!==null&&drillingLag>=3){
      items.push({
        key:'drilling-freshness',
        severity:drillingLag>=7?'warning':'info',
        title:'Falta actualizar sondaje',
        evidence:`Último reporte ${date(data.drillingFreshness?.max_date)}; referencia operacional ${date(data.dataThrough)}.`,
        action:'Revisar los últimos reportes de sondaje antes de tomar decisiones.',
        owner:'JEFE ING. PLA MINA',
        status:'ACTIONABLE',
        closeWhen:'El reporte de sondaje alcanza el corte operacional requerido.',
      });
    }
    return items.sort((a,b)=>({critical:0,warning:1,info:2}[a.severity]-{critical:0,warning:1,info:2}[b.severity]));
  },[data]);
  if(error)return <StatePanel tone="error" title="No fue posible cargar inteligencia de Producción" description={error.message}/>;
  if(isLoading||!data)return <StatePanel tone="neutral" title="Cargando inteligencia operacional" description="Integrando plan, transporte, sondaje y Planta."/>;

  return <div className="space-y-6">
    <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Producción · Mina</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Mina y sectores</h1><p className="mt-2 max-w-4xl text-sm text-muted-foreground">Extracción informada hasta {date(data.mineSourceCutoff||data.dataThrough)}. Detalle de transporte hasta {date(data.transportThrough)} y Datos de planta hasta {date(data.plantThrough)}.</p></div>

    <DocumentedProgramSummary program={data.receivedProgram} mode="mines"/>
    <WhatsappOperationalUpdates mode="mine"/>

    <section className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3" aria-label="Baseline de fuentes de Minas">
      <Metric icon={Target} label="Extracción canónica" value={date(data.mineSourceCutoff||data.dataThrough)} detail="Corte usado para ritmo por mina"/>
      <Metric icon={Truck} label="Transporte detallado" value={date(data.transportThrough)} detail="Trazabilidad de movimientos individuales"/>
      <Metric
        icon={CalendarDays}
        label="Plan mensual vigente"
        value={data.plan?.plan_code||'No vigente'}
        detail={data.plan
          ? `${date(data.plan.period_start)} → ${date(data.plan.period_end)}`
          : data.planBaseline?.latestTaggedPlan
            ? `Último marcado active: ${data.planBaseline.latestTaggedPlan.planCode} · ${date(data.planBaseline.latestTaggedPlan.periodStart)} → ${date(data.planBaseline.latestTaggedPlan.periodEnd)}`
            : 'Sin plan mensual disponible'}
      />
    </section>

    <section className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-end justify-between gap-4 border-b px-4 py-3"><div><h2 className="font-medium">Qué requiere atención</h2><p className="mt-1 text-xs text-muted-foreground">Sólo mostramos lo que necesita atención.</p></div><span className="text-sm font-medium">{executiveExceptions.length}</span></div>
      {executiveExceptions.length===0?<div className="flex items-center gap-3 px-4 py-4"><CheckCircle2 className="h-5 w-5 text-muted-foreground"/><div><p className="text-sm font-medium">Sin excepciones</p><p className="text-xs text-muted-foreground">No hay condiciones que requieran escalamiento.</p></div></div>:<div className="divide-y">{executiveExceptions.slice(0,6).map((item,index)=><div key={item.key} className="grid gap-2 px-4 py-4 md:grid-cols-[72px_1fr]"><div className="text-xs font-semibold text-muted-foreground">P{index+1}</div><div><div className="flex items-start gap-2"><ExceptionIcon severity={item.severity}/><div><p className="text-sm font-medium">{item.title}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{item.evidence}</p><p className="mt-2 text-sm">{item.action}</p><div className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3"><p><strong className="font-medium text-foreground">Responsable:</strong> {item.owner}</p><p><strong className="font-medium text-foreground">Estado:</strong> {item.status}</p><p><strong className="font-medium text-foreground">Cierre:</strong> {item.closeWhen}</p></div></div></div></div></div>)}</div>}
    </section>

    <section className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3">
      <Metric icon={AlertTriangle} label="Alerta" value={n(data.attention.alert)} detail="Requieren atención"/>
      <Metric icon={Activity} label="Vigilancia" value={n(data.attention.watch)} detail="Seguir de cerca"/>
      <Metric icon={CheckCircle2} label="En ritmo" value={n(data.attention.ok)} detail="Sin desvío relevante"/>
    </section>

    <details className="rounded-lg border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Ver datos disponibles</summary>
      <div className="grid gap-px border-t bg-border sm:grid-cols-3">
        <Metric icon={Truck} label="Detalle transporte" value={pct(data.sourceCoverage.transportPlanFraction*100)} detail={`${data.sourceCoverage.elapsedTransportDays}/${data.sourceCoverage.totalPlanDays} días`}/>
        <Metric icon={Factory} label="Tratado Planta" value={data.plantContext?`${n(data.plantContext.treatedTons,1)} t`:'—'} detail={`Hasta ${date(data.plantThrough)}`}/>
        <Metric icon={Beaker} label="Turnos con análisis" value={data.plantContext?pct(data.plantContext.assayCoveragePct):'—'} detail={data.plantContext?`${data.plantContext.assayed}/${data.plantContext.shifts} turnos`:'Sin datos'}/>
      </div>
    </details>

    <section className="overflow-hidden rounded-lg border bg-card"><div className="border-b px-4 py-3"><h2 className="font-medium">Avance por mina</h2><p className="mt-1 text-xs text-muted-foreground">Compara lo extraído con lo esperado a la fecha.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-muted/30 text-xs text-muted-foreground"><tr><th className="px-4 py-3 text-left">Mina</th><th className="px-4 py-3 text-left">Estado</th><th className="px-4 py-3 text-right">Extraído t</th><th className="px-4 py-3 text-right">Esperado t</th><th className="px-4 py-3 text-right">Ritmo</th><th className="px-4 py-3 text-right">Plan del mes t</th><th className="px-4 py-3 text-right">Ley objetivo</th></tr></thead><tbody className="divide-y">{data.mines.map(x=><tr key={x.key} className="hover:bg-muted/20"><td className="px-4 py-3 font-medium">{x.mineName}</td><td className="px-4 py-3">{attentionLabel(x.attention)}</td><td className="px-4 py-3 text-right">{n(x.actualTons,1)}</td><td className="px-4 py-3 text-right">{x.expectedTonsToCutoff?n(x.expectedTonsToCutoff,1):'—'}</td><td className="px-4 py-3 text-right">{pct(x.observedVsExpectedPct)}</td><td className="px-4 py-3 text-right">{x.plannedTons?n(x.plannedTons,1):'—'}</td><td className="px-4 py-3 text-right">{x.plannedGradePct===null?'—':`${n(x.plannedGradePct,3)}%`}</td></tr>)}</tbody></table></div></section>

    {data.sectorReported?.length?<section className="space-y-3 border-t pt-4"><div><h2 className="font-semibold">Extracción por sector · corte {date(data.mineSourceCutoff)}</h2><p className="text-xs text-muted-foreground">Partidas de la estadística original, con la misma unidad y período. Un campo vacío no equivale a cero.</p></div><div className="divide-y">{data.sectorReported.map(s=><div key={s.key} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"><div><p className="font-medium">{s.mine} · {s.sector}</p><p className="text-xs text-muted-foreground">{s.section??'Sin sección'} · {s.sheet}, fila {s.row}</p></div><div className="grid grid-cols-2 gap-2 text-sm"><div><span className="text-xs text-muted-foreground">Real</span><p className="font-medium tabular-nums">{s.actual===null?'Sin dato':n(s.actual,2)+' '+s.unit}</p></div><div><span className="text-xs text-muted-foreground">Esperado al corte</span><p className="font-medium tabular-nums">{s.expected===null?'Sin dato':n(s.expected,2)+' '+s.unit}</p></div><div className="col-span-2 text-xs text-muted-foreground">Desviación {s.gap===null?'Sin comparación':n(s.gap,2)+' '+s.unit} · Cumplimiento {pct(s.compliance)}</div></div></div>)}</div></section>:null}
    <section className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-lg border bg-card p-4"><h2 className="font-medium">Datos de planta</h2><div className="mt-4 grid gap-3 sm:grid-cols-2"><Item label="Ley cabeza global" value={data.plantContext?.avgHeadGradePct==null?'N/D':`${n(data.plantContext.avgHeadGradePct,3)}% Cu`}/><Item label="Recuperación global" value={data.plantContext?.avgRecoveryPct==null?'N/D':pct(data.plantContext.avgRecoveryPct,2)}/></div><div className="mt-4 flex gap-2 rounded-md border px-3 py-3 text-sm text-muted-foreground"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/><p>{data.plantContext?.note||'Sin contexto metalúrgico.'}</p></div></div>
      <div className="rounded-lg border bg-card p-4"><h2 className="font-medium">Cómo leer esta vista</h2><div className="mt-4 space-y-3 text-sm text-muted-foreground"><p><strong className="font-medium text-foreground">Plan:</strong> {data.semantics.plan}</p><p><strong className="font-medium text-foreground">Transporte:</strong> {data.semantics.transport}</p><p><strong className="font-medium text-foreground">Sondaje:</strong> {data.semantics.drilling}</p></div></div>
    </section>

    <section className="rounded-lg border bg-card p-4"><label className="text-xs font-medium text-muted-foreground" htmlFor="sector-select">Elegir mina o sector</label><select id="sector-select" value={row?.key||''} onChange={e=>setSelected(e.target.value)} className="mt-2 h-10 w-full rounded-md border bg-background px-3 text-sm md:max-w-xl">{data.sectors.map(x=><option key={x.key} value={x.key}>{x.mineName} · {x.sectorName}</option>)}</select></section>

    {row?<section className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 xl:grid-cols-6">
      <Metric icon={Truck} label={sectorMeasureLabel} value={row.movements?`${n(row.actualTons,1)} t`:'Sin dato'} detail={row.movements?`${n(row.movements)} movimientos aprobados`:'Sin viajes detallados del período'}/>
      <Metric icon={Drill} label="Sondaje anterior" value={row.drillingReportsHistorical?`${n(row.drillingMetersHistorical,1)} m`:'N/D'} detail={row.drillingReportsHistorical?`${n(row.drillingReportsHistorical)} registros · ${n(row.drillingHoles)} pozos`:'Sin datos asociados'}/>
      <Metric icon={Layers3} label="Avance plan" value={row.plannedAdvanceM?`${n(row.plannedAdvanceM,1)} m`:'N/D'} detail="Sólo línea development atribuida"/>
      <Metric icon={Target} label="Perforación plan" value={row.plannedDrillingM?`${n(row.plannedDrillingM,1)} m`:'N/D'} detail="Sólo línea radial_drilling atribuida"/>
      <Metric icon={MapPinned} label="Datos ligados al sector" value={pct(row.drillingReconciliationPct)} detail="Reportes bien identificados"/>
      <Metric icon={Factory} label="Planta" value="Global" detail="Sin repartir datos sin respaldo"/>
    </section>:<StatePanel tone="neutral" title="Sin sectores disponibles" description="No existe información suficiente para construir contexto sectorial."/>}

    <section className="overflow-hidden rounded-lg border bg-card"><div className="border-b px-4 py-3"><h2 className="font-medium">Contexto histórico por sector</h2><p className="mt-1 text-xs text-muted-foreground">Detalle de registros y sondaje; el avance informado está en la estadística del corte.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm"><thead className="bg-muted/30 text-xs text-muted-foreground"><tr><th className="px-4 py-3 text-left">Mina / sector</th><th className="px-4 py-3 text-right">{sectorTableLabel}</th><th className="px-4 py-3 text-right">Movimientos</th><th className="px-4 py-3 text-right">Sondaje m</th><th className="px-4 py-3 text-right">Avance plan m</th><th className="px-4 py-3 text-right">Perforación plan m</th></tr></thead><tbody className="divide-y">{data.sectors.slice(0,40).map(x=><tr key={x.key} className="hover:bg-muted/20"><td className="px-4 py-3"><button className="text-left font-medium hover:underline" onClick={()=>setSelected(x.key)}>{x.mineName} · {x.sectorName}</button></td><td className="px-4 py-3 text-right">{x.movements?n(x.actualTons,1):'—'}</td><td className="px-4 py-3 text-right">{x.movements?n(x.movements):'—'}</td><td className="px-4 py-3 text-right">{x.drillingReportsHistorical?n(x.drillingMetersHistorical,1):'—'}</td><td className="px-4 py-3 text-right">{x.plannedAdvanceM?n(x.plannedAdvanceM,1):'—'}</td><td className="px-4 py-3 text-right">{x.plannedDrillingM?n(x.plannedDrillingM,1):'—'}</td></tr>)}</tbody></table></div></section>

    <div className="rounded-lg border bg-card px-4 py-3 text-xs leading-5 text-muted-foreground"><strong className="font-medium text-foreground">Nota:</strong> {data.sourceCoverage.policy}</div>
  </div>;
}
function Metric({icon:Icon,label,value,detail}:{icon:any;label:string;value:string;detail:string}){return <div className="bg-card px-4 py-4"><div className="flex items-center justify-between"><p className="text-xs text-muted-foreground">{label}</p><Icon className="h-4 w-4 text-muted-foreground"/></div><p className="mt-2 text-xl font-semibold">{value}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{detail}</p></div>}
function Item({label,value}:{label:string;value:string}){return <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>}
function ExceptionIcon({severity}:{severity:ExecutiveException['severity']}){return severity==='critical'?<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>:severity==='warning'?<Clock3 className="mt-0.5 h-4 w-4 shrink-0"/>:<Activity className="mt-0.5 h-4 w-4 shrink-0"/>}
function attentionLabel(v:Attention){return v==='alert'?'Alerta':v==='watch'?'Vigilancia':v==='ok'?'En ritmo':'Sin comparación'}

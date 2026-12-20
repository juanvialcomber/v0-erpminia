'use client';

import { useMemo, useState } from 'react';
import { ganttDevelopmentPlan as tasks } from '@/lib/gerencia/gantt-development-plan.mjs';
import { buildDependencyIndex, dependencyImpact, strongestCrossAreaDependencies } from '@/lib/gerencia/gantt-dependency-impact.mjs';

const filters=[['all','Todas'],['direct','Directas'],['indirect','Indirectas'],['cross','Otras áreas']] as const;
const button='min-h-10 rounded-md bg-card px-3 text-xs font-medium hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground';
const pageSize=8;

export function Dependencies({areaNames}:{areaNames:Record<string,string>}) {
  const [key,setKey]=useState('MIN-02');
  const [filter,setFilter]=useState<(typeof filters)[number][0]>('all');
  const [limit,setLimit]=useState(pageSize);
  const index=useMemo(()=>{
    try{return buildDependencyIndex(tasks);}
    catch{return null;}
  },[]);
  const leaders=useMemo(()=>index?strongestCrossAreaDependencies(index):[],[index]);
  const impact=index?dependencyImpact(index,key):null;
  if(!impact)return <p role="alert" className="border-t p-4 text-sm text-destructive">No se puede calcular el impacto: revisa las dependencias del plan.</p>;
  const areaName=(unit:string)=>areaNames[unit]??unit;
  const {root,upstream,downstream,directCount,indirectCount,crossAreaCount,otherAreas}=impact;
  function select(taskKey:string){
    setKey(taskKey);setFilter('all');setLimit(pageSize);
  }
  const visible=downstream.filter(row=>filter==='all'||(filter==='direct'&&row.depth===1)||(filter==='indirect'&&row.depth>1)||(filter==='cross'&&row.crossArea));
  return <section className="space-y-4 border-t bg-muted/30 p-4" aria-label="Impacto de dependencias propuestas">
    <div>
      <h3 className="font-semibold">Si se retrasa una tarea, ¿qué queda expuesto?</h3>
      <p className="mt-1 text-xs text-muted-foreground">Usa los vínculos del plan propuesto. El resultado muestra impacto potencial, no atrasos confirmados. No cambia fechas ni vincula compromisos operacionales.</p>
    </div>
    {leaders.length>0&&<div className="flex flex-wrap items-center gap-2" role="group" aria-label="Tareas con mayor alcance entre áreas">
      <span className="text-xs font-medium text-muted-foreground">Mayor alcance entre áreas:</span>
      {leaders.map(item=><button className={button} key={item.root.key} type="button" aria-pressed={item.root.key===key} onClick={()=>select(item.root.key)}>{item.root.key} · {item.otherAreas.length} {item.otherAreas.length===1?'área':'áreas'}</button>)}
    </div>}
    <label className="grid gap-2 text-xs font-medium">Tarea cuyo retraso quieres evaluar
      <select className="min-h-10 w-full min-w-0 rounded-md border bg-card px-2" value={root.key} onChange={e=>select(e.target.value)}>
        {tasks.map(item=><option key={item.key} value={item.key}>{item.key} · {item.title}</option>)}
      </select>
    </label>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="min-w-0 rounded-md bg-card p-3">
        <p className="text-xs font-medium text-primary">{root.key} · {areaName(root.unit)} · {root.priority}</p>
        <p className="mt-1 break-words text-sm font-medium">{root.title}</p>
        <a className="mt-1 inline-flex min-h-8 items-center text-xs text-primary underline" href={'#tarea-'+root.key}>Ver criterio y fuente</a>
      </div>
      <div className="min-w-0 rounded-md bg-card p-3">
        <p className="text-xs font-medium">Requisitos previos directos ({upstream.length})</p>
        {upstream.length?<div className="mt-1 flex flex-wrap gap-2">{upstream.map(item=><button key={item.key} className={button+' bg-muted'} type="button" onClick={()=>select(item.key)} title={item.title}>{item.key} · {areaName(item.unit)}</button>)}</div>:<p className="mt-1 text-xs text-muted-foreground">No tiene requisitos previos en el plan.</p>}
      </div>
    </div>
    <div>
      <h4 className="text-sm font-semibold">Tareas que podrían verse afectadas ({downstream.length})</h4>
      {otherAreas.length>0&&<p className="mt-1 break-words text-xs text-muted-foreground">Otras áreas alcanzadas ({otherAreas.length}): {otherAreas.map(areaName).join(', ')}.</p>}
    </div>
    {downstream.length>0&&<div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar tareas afectadas">
      {filters.map(([value,label])=><button key={value} className={button} type="button" aria-pressed={filter===value} onClick={()=>{setFilter(value);setLimit(pageSize);}}>{label} ({value==='all'?downstream.length:value==='direct'?directCount:value==='indirect'?indirectCount:crossAreaCount})</button>)}
    </div>}
    {!visible.length&&<p role="status" className="text-sm text-muted-foreground">{downstream.length?'No hay tareas con este filtro.':'Ninguna tarea del plan depende de esta.'}</p>}
    {visible.length>0&&<>
      <p className="text-xs text-muted-foreground">Se muestra una ruta por tarea. Si hay varias, se muestra la más corta.</p>
      <ol className="divide-y rounded-md bg-card">
        {visible.slice(0,limit).map(({task,path,depth,crossArea})=><li key={task.key} className="min-w-0 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <a href={'#tarea-'+task.key} className="min-w-0 break-words text-sm font-medium underline-offset-4 hover:underline"><span className="text-primary">{task.key}</span> · {task.title}</a>
            <span className="rounded-md bg-muted px-2 py-1 text-xs">{task.priority} · {depth===1?'Directa':'Indirecta'}</span>
          </div>
          <p className="mt-1 break-words text-xs text-muted-foreground">{areaName(task.unit)}{crossArea?' · otra área':''}</p>
          <p className="mt-1 break-words text-xs" aria-label={'Ruta: '+path.join(', ')}>{path.join(' → ')}</p>
        </li>)}
      </ol>
      {visible.length>limit&&<button className={button} type="button" onClick={()=>setLimit(n=>n+pageSize)}>Mostrar más ({visible.length-limit})</button>}
    </>}
  </section>;
}

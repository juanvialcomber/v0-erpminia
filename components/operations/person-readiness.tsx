'use client';
import {useState} from 'react';
import {expiryState} from '@/lib/operations-review.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
type RecordItem={id:string; credential_name?:string|null; credential_type?:string|null; competency_name?:string|null; status?:string|null; expires_at?:string|null};
const labels={expired:'Vencida',soon:'Vence en 30 días',later:'Fecha posterior',unknown:'Sin fecha verificable'};
export function PersonReadiness({credentials,competencies,epp,role}:{credentials:RecordItem[];competencies:RecordItem[];epp:{id:string;assigned_at?:string|null}[];role?:string|null}) {
  const [filter,setFilter]=useState('all');
  const today=currentChileDate();
  const records=[...credentials.map(r=>({...r,kind:'Credencial',name:r.credential_name||r.credential_type||'Credencial sin nombre'})),...competencies.map(r=>({...r,kind:'Competencia',name:r.competency_name||'Competencia sin nombre'}))]
    .map(r=>({...r,expiry:expiryState(r.expires_at,today) as keyof typeof labels}));
  const visible=records.filter(r=>filter==='all'||r.expiry===filter);
  return <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Vigencia laboral">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Vigencia documental</h3>
      <label className="text-xs">Mostrar <select className="ml-2 rounded-md border bg-background p-2" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="all">Todos</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.entries(labels).map(([k,v])=>
      <button key={k} type="button" aria-pressed={filter===k} onClick={()=>setFilter(k)} className="rounded-md border p-3 text-left aria-pressed:border-primary">
        <p className="text-xs text-muted-foreground">{v}</p><strong className="text-xl">{records.filter(r=>r.expiry===k).length}</strong>
      </button>)}</div>
    <p className="text-xs text-muted-foreground">Fechas de registros RRHH al {today}. La fecha por sí sola no habilita a una persona para trabajar.</p>
    <div className="divide-y">{visible.map(r=><div key={r.kind+r.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
      <div><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.kind} · Estado registrado: {r.status||'Sin dato'}</p></div>
      <div className="text-xs"><p className={r.expiry==='expired'?'text-destructive font-medium':'font-medium'}>{labels[r.expiry]}</p><p>{r.expires_at||'Sin fecha'}</p></div>
    </div>)}</div>
    {!visible.length && <p className="text-sm text-muted-foreground">No hay registros en esta selección. No acredita cumplimiento.</p>}
    <div className="border-t pt-3"><p className="font-medium text-sm">EPP · {epp.length} asignaciones registradas</p>
      {!!epp.length && <details className="mt-2 text-xs"><summary className="cursor-pointer">Ver fechas de asignación</summary><ul className="mt-2 space-y-1">{epp.map(r=><li key={r.id}>{r.assigned_at||'Sin fecha'}</li>)}</ul></details>}
      <p className="mt-2 text-xs text-muted-foreground">Una asignación registrada no confirma entrega, condición ni vigencia del equipo.</p>
      <nav className="mt-3 flex flex-wrap gap-4 text-xs font-medium text-primary"><a className="underline" href="/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones">Capacitaciones HSE</a><a className="underline" href={"/dashboard/sostenibilidad/prevencion-riesgos/epp"+(role?"?cargo="+encodeURIComponent(role):"")}>Control EPP{role?" · "+role:""}</a></nav>
    </div>
  </section>
}

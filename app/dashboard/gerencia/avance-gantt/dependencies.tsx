import { useState } from 'react';
import { ganttDevelopmentPlan as tasks } from '@/lib/gerencia/gantt-development-plan.mjs';

type Task = typeof tasks[number];

export function Dependencies() {
  const [key, select] = useState('MIN-02');
  const task = tasks.find(item => item.key === key) ?? tasks[0];
  const before = tasks.filter(item => task.dependsOn.includes(item.key));
  const after = tasks.filter(item => item.dependsOn.includes(task.key));

  function neighbors(label: string, items: Task[]) {
    return <div className="space-y-2">
      <h4 className="text-sm font-medium text-muted-foreground">{label} · {items.length}</h4>
      {items.length === 0 && <p>Sin tareas vinculadas</p>}
      {items.map(item => (
        <button type="button" key={item.key} onClick={() => select(item.key)}
          className="block w-full rounded-lg border bg-card p-3 text-left hover:border-primary">
          <strong className="mr-2 text-primary">{item.key}</strong>{item.title}
        </button>
      ))}
    </div>;
  }

  return <div className="space-y-4 border-t bg-muted/30 p-4 text-xs">
    <label className="grid gap-2 font-medium">Dependencias del plan propuesto
      <select className="min-h-10 w-full min-w-0 rounded-md border bg-card px-2" value={task.key} onChange={e => select(e.target.value)}>
        {tasks.map(item => <option key={item.key} value={item.key}>{item.key} · {item.title}</option>)}
      </select>
    </label>
    <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
      {neighbors('Requiere', before)}
      <span aria-hidden className="mx-auto w-fit rotate-90 text-center text-xl text-primary md:rotate-0">→</span>
      <a className="rounded-lg bg-primary p-4 text-primary-foreground" href={'#tarea-' + task.key}>
        <strong>{task.key} · {task.priority}</strong>
        <p className="my-2 text-sm font-medium">{task.title}</p>
        <span className="underline">Ver criterio y fuente</span>
      </a>
      <span aria-hidden className="mx-auto w-fit rotate-90 text-center text-xl text-primary md:rotate-0">→</span>
      {neighbors('Dependen de esta tarea', after)}
    </div>
    <p className="text-muted-foreground">Selecciona otra tarea para seguir sus vínculos. Las propuestas no acreditan ejecución.</p>
  </div>;
}

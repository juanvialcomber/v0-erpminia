'use client';
export function ReviewToolbar({query,onQuery,placeholder,filter,onFilter,options,count,total}:{
  query:string; onQuery:(q:string)=>void; placeholder:string; filter:string; onFilter:(f:string)=>void;
  options:readonly (readonly [string,string])[]; count:number; total:number;
}) {
  return <div className="space-y-3 rounded-lg border bg-card p-3">
    <div className="flex flex-wrap gap-2">
      <label className="min-w-0 flex-1 text-xs font-medium">Buscar
        <input type="search" value={query} onChange={e=>onQuery(e.target.value)} placeholder={placeholder}
          className="mt-1 block h-10 w-full rounded-md border bg-background px-3 text-sm"/>
      </label>
      <label className="min-w-0 text-xs font-medium">Mostrar
        <select value={filter} onChange={e=>onFilter(e.target.value)} className="mt-1 block h-10 max-w-full rounded-md border bg-background px-3 text-sm">
          {options.map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>
    </div>
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span role="status">{count} de {total} registros disponibles</span>
      <button className="underline underline-offset-4" type="button" onClick={()=>{onQuery('');onFilter('all')}}>Limpiar filtros</button>
    </div>
  </div>
}

'use client';

import {useState,type FormEvent} from 'react';
import useSWR from 'swr';
import type {GanttDocumentKey} from '@/lib/gerencia/gantt-document-evidence.mjs';

export type GanttDocument=GanttDocumentKey&{name:string;category:string};
type DocumentPage={available:boolean;documents:GanttDocument[];nextOffset:number|null};
const route='/api/gerencia/gantt-performance/documents';
const control='min-h-10 rounded-md bg-muted px-3 text-sm disabled:opacity-50';

export function ganttDocumentHref(commitmentId:string,params:Record<string,string>){
  return route+'?'+new URLSearchParams({commitmentId,...params});
}

async function loadDocuments(url:string):Promise<DocumentPage>{
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
  const body=await response.json();
  if(!response.ok)throw new Error(body.error||'No se pudieron cargar los documentos.');
  return body;
}

export function GanttDocumentPicker({commitmentId,selected,onSelect,disabled}:{
  commitmentId:string;selected:GanttDocument|null;onSelect:(document:GanttDocument|null)=>void;disabled:boolean;
}){
  const [input,setInput]=useState('');
  const [query,setQuery]=useState('');
  const [offset,setOffset]=useState(0);
  const {data,error,isLoading}=useSWR(ganttDocumentHref(commitmentId,{q:query,offset:String(offset)}),loadDocuments);
  function search(e?:FormEvent){
    e?.preventDefault();
    setQuery(input.trim());setOffset(0);
  }
  if(data?.available===false)return <p className="text-xs text-muted-foreground">Esta área aún no tiene un selector documental autorizado. Puedes indicar un respaldo manual.</p>;
  return <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
    <legend className="text-xs font-medium">Documento registrado (opcional)</legend>
    {selected?<div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-2 text-sm">
      <span className="min-w-0 break-words">{selected.name}{selected.version?' · v'+selected.version:''}</span>
      <a className="text-primary underline" target="_blank" rel="noopener noreferrer" href={ganttDocumentHref(commitmentId,{documentId:selected.id,version:selected.version})}>Abrir archivo</a>
      <button className={control} type="button" onClick={()=>onSelect(null)}>Quitar</button>
    </div>:<>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Buscar documento por nombre" type="search" value={input} maxLength={100}
          className="min-h-10 min-w-0 flex-1 rounded-md border bg-background p-2 text-sm" placeholder="Buscar por nombre"
          onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.stopPropagation();search(e);}}}/>
        <button className={control} type="button" onClick={()=>search()}>Buscar</button>
      </div>
      {isLoading&&<p className="text-xs text-muted-foreground" role="status">Buscando documentos…</p>}
      {error&&<p className="text-xs text-destructive" role="alert">{error.message} Puedes indicar un respaldo manual.</p>}
      {data&&!error&&(data.documents.length?<ul aria-label="Documentos de esta área" className="max-h-48 overflow-y-auto rounded-md bg-background">
        {data.documents.map(doc=><li key={doc.id}><button type="button" className="min-h-10 w-full break-words px-2 py-1 text-left text-sm hover:bg-muted focus-visible:bg-muted"
          onClick={()=>onSelect(doc)}>{doc.name}<span className="ml-2 text-xs text-muted-foreground">{[doc.category,doc.version?'v'+doc.version:''].filter(Boolean).join(' · ')}</span></button></li>)}
      </ul>:<p className="text-xs text-muted-foreground" role="status">No se encontraron documentos para esta búsqueda.</p>)}
      {(offset>0||data?.nextOffset!=null)&&<div className="flex gap-2">
        {offset>0&&<button className={control} type="button" onClick={()=>setOffset(n=>Math.max(0,n-20))}>Anterior</button>}
        {data?.nextOffset!=null&&<button className={control} type="button" onClick={()=>setOffset(data.nextOffset!)}>Siguiente</button>}
      </div>}
    </>}
    <p className="text-xs text-muted-foreground">El archivo seleccionado se comprueba en Storage al confirmar el cierre.</p>
  </fieldset>;
}

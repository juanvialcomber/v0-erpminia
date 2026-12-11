'use client';
import {useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
type Entry={id:string;sent_date:string;message_id:number};
type Metrics={rows:number;widthErrors:number;formulaRows:number;mergedShiftRows:number;partial:boolean};
type Progress={total:number;completed:number;completedIds:string[];blocked:boolean;blockedIds:string[];last?:{id:string;before:Metrics;after:Metrics}};
const api='/api/admin/whatsapp/metal-reprocess';
export function MetalReprocessPanel(){
  const [manifest,setManifest]=useState<unknown>(null),[entries,setEntries]=useState<Entry[]>([]);
  const [progress,setProgress]=useState<Progress|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const running=useRef(false),stop=useRef(false);
  async function call(input:unknown,action:'status'|'next'):Promise<Progress>{
    const r=await fetch(api,{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,manifest:input})});
    const data=await r.json().catch(()=>null);
    if(!r.ok||!data||data.total!==62||typeof data.completed!=='number')throw Error(data?.error||'No se pudo comprobar el lote.');
    return data;
  }
  async function load(file:File){
    setError('');setProgress(null);setManifest(null);setEntries([]);
    try{
      if(file.size>65536)throw Error('Manifiesto demasiado grande.');
      const input=JSON.parse(await file.text());
      const p=await call(input,'status');
      setManifest(input);setEntries(input.attachments);setProgress(p);
    }catch(e){setError(e instanceof Error?e.message:'Manifiesto no válido.');}
  }
  async function run(){
    if(running.current||!manifest||!progress||progress.blocked||progress.completed===progress.total)return;
    running.current=true;stop.current=false;setBusy(true);setError('');
    try{
      let p=await call(manifest,'status');setProgress(p);
      while(!stop.current&&!p.blocked&&p.completed<p.total){
        const next=await call(manifest,'next');setProgress(next);
        if(next.completed<=p.completed)break;
        p=next;
      }
    }catch(e){
      setError(e instanceof Error?e.message:'Intento no confirmado.');
      try{setProgress(await call(manifest,'status'));}catch{/* keep last verified progress */}
    }finally{running.current=false;setBusy(false);}
  }
  return <details className="border-t pt-3">
    <summary className="cursor-pointer text-sm font-medium">Recuperar lecturas metalúrgicas históricas</summary>
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted-foreground">Lote autorizado de 62 fotografías de Planta Patagua. Conserva la lectura anterior y genera una comparación privada por archivo. No actualiza producción.</p>
      <label className="block text-sm font-medium">Manifiesto del lote
        <input className="mt-1 block w-full text-sm" type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void load(file)}}/>
      </label>
      {error?<p role="alert" className="text-sm text-destructive">{error}</p>:null}
      {progress?<div className="space-y-2">
        <p role="status" className="text-sm"><strong>{progress.completed}/{progress.total}</strong> comparaciones guardadas. {progress.blocked?'Existe un intento sin recibo confirmado. Revisión necesaria.':progress.completed===progress.total?'Lote completo, pendiente de revisión.':busy?'Procesando la siguiente fotografía.':'Listo para ejecutar.'}</p>
        <progress className="w-full" value={progress.completed} max={progress.total} aria-label="Comparaciones guardadas"/>
        <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy||progress.blocked||progress.completed===progress.total} onClick={()=>void run()}>{busy?'Procesando…':'Reprocesar pendientes'}</Button>{busy?<Button type="button" variant="outline" onClick={()=>{stop.current=true}}>Detener después de esta foto</Button>:null}</div>
        <p className="text-xs text-muted-foreground">Se realiza una lectura de IA por original pendiente. Mantén abierta la página; puedes volver a cargar el mismo manifiesto para continuar. Un intento incierto no se repite automáticamente.</p>
        {progress.last?<p className="text-sm">Última foto: desajustes de columnas {progress.last.before.widthErrors} → {progress.last.after.widthErrors}; filas con fórmulas erróneas {progress.last.before.formulaRows} → {progress.last.after.formulaRows}. No equivale a validación de las cifras.</p>:null}
        {progress.completedIds.length>0?<details><summary className="cursor-pointer text-sm font-medium">Comparaciones disponibles ({progress.completedIds.length})</summary><div className="mt-2 max-h-48 space-y-1 overflow-y-auto">{entries.filter(e=>progress.completedIds.includes(e.id)).map(e=><a key={e.id} className="block text-sm underline underline-offset-2" href={api+'?receipt='+e.id}>{e.sent_date} · evidencia #{e.message_id} · descargar comparación</a>)}</div></details>:null}
      </div>:null}
    </div>
  </details>;
}

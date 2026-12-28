'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { BudgetCostControl } from './budget-cost-control';

type Document = { id: string; original_name: string; sha256: string; created_at: string };
type Cell = { address: string; value: string; formula: string | null; error: boolean; rawNumber?: number | null };
type Sheet = { name: string; range: string; cells: Cell[] };
type Book = { document: { id: string; name: string; sha256: string }; sheets: Sheet[] };
const endpoint = '/api/project-control/canonical-workbooks';
function columnName(index: number) { let s = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; }
function bounds(range: string) {
  const end = range.split(':').pop()?.match(/^([A-Z]+)(\d+)$/);
  if (!end) return { rows: 0, cols: 0 };
  const cols = [...end[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  return { rows: Math.min(Number(end[2]), 1000), cols: Math.min(cols, 100) };
}

export function CanonicalBudgetWorkbook() {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loadingDocuments, setLoadingDocuments] = useState(true);
  const [canEdit, setCanEdit] = useState(false);
  const [book, setBook] = useState<Book | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [selectedId,setSelectedId] = useState('');
  const [showOriginal,setShowOriginal] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const reload = useCallback(async () => {
    const response = await fetch(endpoint, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'No se pudieron cargar los documentos.');
    setDocuments(data.documents); setCanEdit(data.can_edit);
    return data.documents as Document[];
  }, []);
  const open = useCallback(async (id: string) => {
    setSelectedId(id);setShowOriginal(false);setBusy(true); setError(''); setBook(null);
    try {
      const response = await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo abrir el archivo.');
      setBook(data); setSheetName(data.sheets[0]?.name ?? '');
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo abrir el archivo.'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => {
    void (async () => {
      try {
        const items = await reload();
        if (items.length > 0) await open(items[0].id);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudieron cargar los documentos.');
      } finally {
        setLoadingDocuments(false);
      }
    })();
  }, [reload, open]);
  async function upload() {
    if (!file) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const form = new FormData(); form.set('file', file);
      const response = await fetch(endpoint, { method: 'POST', body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo guardar el archivo.');
      setFile(null); setMessage(data.existing ? 'Este archivo ya estaba registrado.' : 'Archivo original guardado en Finanzas.');
      await reload(); await open(data.id);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar el archivo.'); }
    finally { setBusy(false); }
  }
  const sheet = book?.sheets.find(s => s.name === sheetName);
  const cells = useMemo(() => new Map(sheet?.cells.map(c => [c.address, c]) ?? []), [sheet]);
  const size = bounds(sheet?.range ?? '');
  return <section aria-label="Documento de presupuesto 2027" className="min-w-0 space-y-4">
    <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 flex-1">
        <label htmlFor="budget-document" className="mb-1 block text-xs font-medium text-muted-foreground">Documento fuente</label>
        <select id="budget-document" value={selectedId} disabled={busy||loadingDocuments||documents.length===0} onChange={event=>void open(event.target.value)}
          className="min-h-11 w-full max-w-xl rounded-md border bg-card px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
          {!selectedId&&<option value="">{loadingDocuments?'Cargando documentos…':'Selecciona un documento'}</option>}
          {documents.map(d=><option key={d.id} value={d.id}>{d.original_name} · {new Date(d.created_at).toLocaleDateString('es-CL',{timeZone:'America/Santiago'})}</option>)}
        </select>
        <p className="mt-1 text-xs text-muted-foreground">Archivo de referencia; no acredita aprobación presupuestaria.</p>
      </div>
      {book&&<a className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border px-4 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" href={`${endpoint}?id=${encodeURIComponent(book.document.id)}&download=1`}>Descargar Excel original</a>}
    </div>
    {error&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"><p>{error}</p>{selectedId&&<Button variant="outline" type="button" onClick={()=>void open(selectedId)} disabled={busy}>Reintentar</Button>}</div>}
    {message&&<p role="status" className="text-sm">{message}</p>}
    {loadingDocuments||busy?<p role="status" className="text-sm text-muted-foreground">{loadingDocuments?'Cargando presupuesto 2027…':'Consultando documento…'}</p>:documents.length===0&&!error?<p className="text-sm text-muted-foreground">No hay documentos de presupuesto 2027 registrados.</p>:null}
    {book&&<><BudgetCostControl book={book}/>
      <details className="min-w-0 rounded-md border p-3" open={showOriginal} onToggle={event=>setShowOriginal(event.currentTarget.open)}>
        <summary className="min-h-10 cursor-pointer py-2 text-sm font-semibold">Excel original · hojas y fórmulas</summary>
        {showOriginal&&<div className="space-y-3 border-t pt-3">
          <label className="flex flex-wrap items-center gap-2 text-xs font-medium">Hoja <select className="min-h-11 max-w-full rounded-md border bg-background px-3 text-sm" value={sheetName} onChange={e=>setSheetName(e.target.value)}>{book.sheets.map(s=><option key={s.name}>{s.name}</option>)}</select></label>
          <p className="break-all text-xs text-muted-foreground">Valores guardados en el Excel · SHA-256: {book.document.sha256}</p>
          <div className="max-h-[60vh] overflow-auto rounded-md border border-border"><table className="min-w-max border-collapse text-xs"><thead><tr><th className="sticky left-0 top-0 z-20 bg-background p-2">Fila</th>{Array.from({ length:size.cols },(_,c)=><th className="sticky top-0 bg-background p-2" key={c}>{columnName(c)}</th>)}</tr></thead><tbody>{Array.from({length:size.rows},(_,row)=><tr key={row}><th className="sticky left-0 bg-background p-2 text-muted-foreground">{row+1}</th>{Array.from({length:size.cols},(_,col)=>{const cell=cells.get(`${columnName(col)}${row+1}`);return <td className="max-w-72 whitespace-pre-wrap border border-border/50 p-2 align-top" key={col} title={cell?.formula?`Fórmula: =${cell.formula}`:undefined}>{cell?.value}{cell?.formula&&<span className="ml-1 text-muted-foreground" aria-label="Contiene fórmula">ƒ</span>}</td>;})}</tr>)}</tbody></table></div>
          {(size.rows===1000||size.cols===100)&&<p className="text-xs text-muted-foreground">La vista tiene un límite de filas o columnas. Descarga el original para ver el libro completo.</p>}
        </div>}
      </details>
    </>}
    {canEdit&&<details className="rounded-md border p-3"><summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">Registrar otro documento</summary><div className="flex flex-wrap items-end gap-3 pt-3"><label className="text-sm">Archivo original XLSX<input className="block max-w-full py-2" type="file" accept=".xlsx" onChange={e=>setFile(e.target.files?.[0]??null)}/></label><Button type="button" disabled={!file||busy} onClick={()=>void upload()}>Guardar documento</Button></div></details>}
  </section>;
}

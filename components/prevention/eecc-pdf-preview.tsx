'use client';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Button } from '@/components/ui/button';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 300;

async function readPdf(response: Response) {
  if (!response.ok) {
    throw new Error(response.status === 409
      ? 'El archivo cambió. Cierra y vuelve a abrir la revisión.'
      : 'No se pudo cargar la vista previa.');
  }
  if (!response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    throw new Error('El archivo es demasiado grande para la vista previa. Usa Descargar.');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new Error('El archivo es demasiado grande para la vista previa. Usa Descargar.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export function EeccPdfPreview({ source, name }: { source: string; name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(320);
  const [drawn, setDrawn] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = new ResizeObserver(() => setWidth(Math.max(1, element.clientWidth - 16)));
    resize.observe(element);
    return () => resize.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let task: PDFDocumentLoadingTask | undefined;
    setPdf(null); setError(''); setDrawn(false); setPage(1); setZoom(1);
    const timeout = setTimeout(() => {
      if (!active) return;
      controller.abort();
      if (task) void task.destroy().catch(() => undefined);
      if (active) setError('La vista previa tardó demasiado. Puedes reintentar.');
    }, 20_000);
    void (async () => {
      try {
        const [library, response] = await Promise.all([
          import('pdfjs-dist'),
          fetch(source, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal }),
        ]);
        const data = await readPdf(response);
        if (!active || controller.signal.aborted) return;
        library.GlobalWorkerOptions.workerSrc = `/vendor/eecc-pdf/pdf.worker-${library.version}.mjs`;
        task = library.getDocument({ data, enableXfa: false, useWasm: false, disableWorkerRendering: true });
        const loaded = await task.promise;
        if (loaded.numPages > MAX_PAGES) {
          await task.destroy();
          throw new Error('Este PDF supera las 300 páginas de vista previa. Usa Descargar.');
        }
        if (active && !controller.signal.aborted) setPdf(loaded);
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error && err.name === 'PasswordException'
          ? 'Este PDF tiene contraseña. Descárgalo para abrirlo.'
          : err instanceof Error && err.name === 'Error' && /^(El archivo|No se pudo|Este PDF)/.test(err.message)
            ? err.message : 'No se pudo mostrar este PDF. Puedes descargarlo o reintentar.');
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => { active = false; clearTimeout(timeout); controller.abort(); if (task) void task.destroy().catch(() => undefined); };
  }, [source, attempt]);

  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !target) return;
    let active = true;
    let task: RenderTask | undefined;
    setDrawn(false);
    void (async () => {
      try {
        const item = await pdf.getPage(page);
        if (!active) return;
        const original = item.getViewport({ scale: 1 });
        const scale = Math.min((width / original.width) * zoom, 2400 / Math.max(original.width, original.height));
        const view = item.getViewport({ scale });
        target.width = Math.max(1, Math.ceil(view.width));
        target.height = Math.max(1, Math.ceil(view.height));
        task = item.render({ canvas: target, viewport: view, annotationMode: 0 });
        await task.promise;
        if (active) setDrawn(true);
      } catch {
        if (active) setError('No se pudo dibujar la página. Puedes descargar el archivo o reintentar.');
      }
    })();
    return () => { active = false; task?.cancel(); };
  }, [pdf, page, zoom, width]);

  return (
    <section aria-label="Vista previa PDF" className="min-w-0 space-y-2">
      {pdf && !error && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Controles de vista previa">
          <Button type="button" size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
          <span className="px-1 text-sm tabular-nums" aria-live="polite">Página {page} de {pdf.numPages}</span>
          <Button type="button" size="sm" variant="outline" disabled={page === pdf.numPages} onClick={() => setPage(page + 1)}>Siguiente</Button>
          <Button type="button" size="sm" variant="ghost" disabled={zoom <= .75} aria-label="Alejar" onClick={() => setZoom(zoom - .25)}>−</Button>
          <Button type="button" size="sm" variant="ghost" disabled={zoom >= 2} aria-label="Acercar" onClick={() => setZoom(zoom + .25)}>+</Button>
          <Button type="button" size="sm" variant="ghost" disabled={zoom === 1} onClick={() => setZoom(1)}>Ajustar</Button>
        </div>
      )}
      <div ref={viewport} className="max-h-[48dvh] min-w-0 overflow-auto rounded-lg bg-muted/60 p-2">
        {error ? <div className="space-y-2 p-3"><p role="alert" className="text-sm text-destructive">{error}</p><Button type="button" size="sm" variant="outline" onClick={() => setAttempt(attempt + 1)}>Reintentar</Button></div> : !drawn ? <p role="status" className="p-3 text-sm text-muted-foreground">Cargando vista previa…</p> : null}
        <canvas ref={canvas} role="img" aria-label={`Página ${page} de ${name}`} hidden={!drawn || !!error} className="mx-auto bg-white" />
      </div>
    </section>
  );
}

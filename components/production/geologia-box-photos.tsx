'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { Camera } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BOX_PHOTO_LIMIT } from '@/lib/geology-ai/testigoteca-photos.mjs';

type Photo = { id: string; box_photo_kind: string; created_at: string };
const label: Record<string, string> = { general: 'Caja completa', label: 'Rótulo', detail: 'Detalle del testigo' };

async function photoRequest(url: string, body?: FormData) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...(body ? { method: 'POST', body } : {}) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || (response.status === 413 ? 'La foto supera los 4 MB.' : 'No se pudo consultar o guardar la foto.'));
  return result;
}

export function GeologiaBoxPhotos({boxId, code, canWrite}: {boxId: string; code: string; canWrite: boolean}) {
  const url = '/api/produccion/geologia/testigoteca/fotos?boxId=' + encodeURIComponent(boxId);
  const { data, error, isLoading, mutate } = useSWR<{ images: Photo[]; more: boolean }>(url, photoRequest);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canWrite || !data || busy) return;
    const form = e.currentTarget;
    const body = new FormData(form);
    const file = body.get('image');
    setFailure(''); setNotice('');
    if (!(file instanceof File) || !file.size || file.size > BOX_PHOTO_LIMIT) {
      setFailure('Selecciona una imagen de hasta 4 MB.'); return;
    }
    body.set('boxId',boxId);
    setBusy(true);
    try {
      await photoRequest(url, body);
      form.reset();
      setNotice('Foto registrada en ' + code + '.');
      void mutate();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'No se pudo guardar la foto.');
    } finally { setBusy(false); }
  }

  return <section className="rounded-xl border bg-card p-5" aria-label={'Fotos de ' + code}>
    <h5 className="flex items-center gap-2 text-sm font-semibold"><Camera className="h-4 w-4" />Fotos de {code}</h5>
    {isLoading ? <p className="mt-2 text-sm">Consultando fotos…</p> : null}
    {error ? <p role="alert" className="mt-2 text-sm text-muted-foreground">{error.message}</p> : null}
    {data && !data.images.length ? <p className="mt-2 text-sm text-muted-foreground">Esta caja aún no tiene fotos vinculadas.</p> : null}
    {data?.images.length ? <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">{data.images.map(photo => {
      const src = url + '&imageId=' + encodeURIComponent(photo.id);
      const title = label[photo.box_photo_kind] || 'Foto';
      return <li key={photo.id}><a className="block rounded-md border p-2 text-xs" href={src} target="_blank" rel="noreferrer">
        {/* Use the authenticated app route; image optimizers do not forward its session. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} loading="lazy" alt={title + ' de ' + code} className="mb-1 aspect-[4/3] w-full rounded object-contain" />
        {title} · {new Date(photo.created_at).toLocaleDateString('es-CL')}
      </a></li>;
    })}</ul> : null}
    {data?.more ? <p className="mt-2 text-xs text-muted-foreground">Se muestran las últimas 50 fotos.</p> : null}
    {data && canWrite ? <form className="mt-3 grid gap-2 text-sm" onSubmit={e => void upload(e)}>
      <label className="grid gap-1">Imagen (JPEG, PNG o WebP, hasta 4 MB)
        <Input name="image" type="file" accept="image/jpeg,image/png,image/webp" required />
      </label>
      <label className="flex flex-wrap items-center gap-2">Tipo de foto
        <select name="kind" className="rounded-md border bg-background px-2 py-1">
          {Object.entries(label).map(([kind, text]) => <option value={kind} key={kind}>{text}</option>)}
        </select>
      </label>
      <label><input type="checkbox" name="depthLabelVisible" value="yes" /> El rótulo de profundidad se distingue</label>
      <label><input type="checkbox" name="scalePresent" value="yes" /> Se ve una escala en la foto</label>
      <label><input type="checkbox" name="confirmed" value="yes" required /> Confirmo que la foto corresponde a {code}</label>
      <Button type="submit" size="sm" disabled={busy} className="justify-self-start">{busy ? 'Guardando…' : 'Guardar foto'}</Button>
    </form> : null}
    {notice ? <p role="status" className="mt-2 text-sm">{notice}</p> : null}
    {failure ? <p role="alert" className="mt-2 text-sm text-destructive">{failure}</p> : null}
  </section>;
}

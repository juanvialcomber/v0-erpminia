'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';

type DocumentSlot = {
  id: string;
  slot_index: number;
  documento_nombre: string;
  file_name: string | null;
  file_size_bytes?: number | null;
  uploaded_at?: string | null;
  l1_status?: string | null;
  l1_observaciones?: string | null;
};
type Folder = { id: string; status: string; submitted_at: string | null; compliance_period?: string | null };

async function responseJson(response: Response) {
  return response.json().catch(() => ({}));
}
const statusLabel: Record<string, string> = {
  pendiente: 'Pendiente de envío',
  rechazado: 'Requiere correcciones',
  rechazada: 'Requiere correcciones',
  en_revision_l1: 'En revisión',
  en_revision_l2: 'En revisión',
  aprobado: 'Aprobada',
};

export default function LaPataguaProviderPortal() {
  const [rut, setRut] = useState('');
  const [password, setPassword] = useState('');
  const [company, setCompany] = useState('');
  const [folder, setFolder] = useState<Folder | null>(null);
  const [documents, setDocuments] = useState<DocumentSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | 'submit' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadPortal = useCallback(async () => {
    const sessionResponse = await fetch('/api/lapatagua/proveedores/session', { credentials: 'include', cache: 'no-store' });
    const session = await responseJson(sessionResponse);
    if (!sessionResponse.ok || !session.authenticated) {
      setCompany('');
      setFolder(null);
      setDocuments([]);
      return false;
    }
    setCompany(session.company?.name || 'Empresa contratista');
    const docsResponse = await fetch('/api/lapatagua/proveedores/documents', { credentials: 'include', cache: 'no-store' });
    const payload = await responseJson(docsResponse);
    if (!docsResponse.ok) throw new Error(payload.error || 'No se pudo cargar la carpeta.');
    setFolder(payload.folder || null);
    setDocuments(payload.documents || []);
    return true;
  }, []);

  useEffect(() => {
    loadPortal().catch((e) => setError(e instanceof Error ? e.message : 'No se pudo cargar el portal.'))
      .finally(() => setLoading(false));
  }, [loadPortal]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const response = await fetch('/api/lapatagua/proveedores/session', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rut, password }),
      });
      const payload = await responseJson(response);
      if (!response.ok) throw new Error(payload.error || 'No se pudo iniciar sesión.');
      setCompany(payload.company?.name || 'Empresa contratista');
      setPassword('');
      await loadPortal();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo iniciar sesión.');
    } finally {
      setLoading(false);
    }
  }

  async function upload(slotIndex: number, file?: File) {
    if (!file) return;
    setError('');
    setNotice('');
    setBusy(slotIndex);
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('slot_index', String(slotIndex));
      const response = await fetch('/api/lapatagua/proveedores/documents', {
        method: 'POST', credentials: 'include', body: form,
      });
      const payload = await responseJson(response);
      if (!response.ok) throw new Error(payload.error || 'No se pudo cargar el archivo.');
      setNotice('Documento cargado.');
      await loadPortal();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el archivo.');
    } finally {
      setBusy(null);
    }
  }

  async function submitFolder() {
    setError('');
    setNotice('');
    setBusy('submit');
    try {
      const response = await fetch('/api/lapatagua/proveedores/submit', {
        method: 'POST', credentials: 'include',
      });
      const payload = await responseJson(response);
      if (!response.ok) throw new Error(payload.error || 'No se pudo enviar la carpeta.');
      setNotice(`Carpeta enviada a Legal con ${payload.documents_count} documento(s).`);
      await loadPortal();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo enviar la carpeta.');
    } finally {
      setBusy(null);
    }
  }

  async function logout() {
    await fetch('/api/lapatagua/proveedores/session', { method: 'DELETE', credentials: 'include' });
    setCompany('');
    setFolder(null);
    setDocuments([]);
  }

  const canEdit = Boolean(folder && ['pendiente', 'rechazado', 'rechazada'].includes(folder.status));

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-6">
      <div className="mx-auto w-full max-w-4xl">
        <header className="mb-8 flex items-center justify-between border-b border-slate-800 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">MOTIL · La Patagua</p>
            <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Portal de proveedores</h1>
            <p className="mt-2 text-sm text-slate-400">Carga y seguimiento de documentos de contratistas.</p>
          </div>
          {company && <button onClick={logout} className="rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-900">Salir</button>}
        </header>

        {error && <div role="alert" className="mb-4 rounded-lg border border-red-900 bg-red-950/60 px-4 py-3 text-sm text-red-200">{error}</div>}
        {notice && <div role="status" className="mb-4 rounded-lg border border-emerald-900 bg-emerald-950/50 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

        {loading ? <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-sm text-slate-400">Cargando portal…</div> : !company ? (
          <section className="mx-auto max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl sm:p-8">
            <h2 className="text-xl font-semibold">Ingreso de contratistas</h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">Ingresa con el RUT registrado de tu empresa y la clave asignada.</p>
            <form onSubmit={login} className="mt-6 space-y-4">
              <label className="block text-sm font-medium">RUT
                <input required value={rut} onChange={(e) => setRut(e.target.value)} autoComplete="username" inputMode="text" placeholder="12.345.678-9" className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-base outline-none focus:border-cyan-400" />
              </label>
              <label className="block text-sm font-medium">Clave
                <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-base outline-none focus:border-cyan-400" />
              </label>
              <button disabled={loading} className="w-full rounded-lg bg-cyan-400 px-4 py-3 font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50">
                Ingresar
              </button>
            </form>
          </section>
        ) : (
          <section className="space-y-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Empresa</p>
              <h2 className="mt-1 text-xl font-semibold">{company}</h2>
              {folder && <p className="mt-3 text-sm text-slate-300">Estado: <span className="font-semibold text-cyan-200">{statusLabel[folder.status] || folder.status}</span></p>}
            </div>

            {!folder ? (
              <div className="rounded-2xl border border-amber-900/70 bg-amber-950/30 p-6 text-sm leading-6 text-amber-100">
                No hay una carpeta de documentos asignada a esta empresa todavía. Solicita a Legal de La Patagua que habilite la carpeta.
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6">
                  <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <h3 className="text-lg font-semibold">Documentos requeridos</h3>
                      <p className="text-sm text-slate-400">PDF, Word o Excel · máximo 50 MB por archivo.</p>
                    </div>
                    <span className="text-sm text-slate-400">{documents.filter((d) => d.file_name).length}/{documents.length} cargados</span>
                  </div>
                  <div className="divide-y divide-slate-800">
                    {documents.map((doc) => (
                      <div key={doc.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{doc.slot_index}. {doc.documento_nombre}</p>
                          <p className="mt-1 truncate text-xs text-slate-400">{doc.file_name || 'Sin archivo cargado'}</p>
                          {doc.l1_status === 'no_cumple' && doc.l1_observaciones && <p className="mt-1 text-xs text-amber-300">Observación: {doc.l1_observaciones}</p>}
                        </div>
                        {canEdit && (
                          <label className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800">
                            {busy === doc.slot_index ? 'Subiendo…' : doc.file_name ? 'Reemplazar' : 'Cargar archivo'}
                            <input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" className="sr-only" disabled={busy !== null} onChange={(e) => { const file = e.target.files?.[0]; void upload(doc.slot_index, file); e.currentTarget.value = ''; }} />
                          </label>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                {canEdit && (
                  <div className="flex justify-end">
                    <button onClick={submitFolder} disabled={busy !== null || documents.every((d) => !d.file_name)} className="rounded-lg bg-cyan-400 px-5 py-3 font-semibold text-slate-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50">
                      {busy === 'submit' ? 'Enviando…' : 'Enviar carpeta a revisión'}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
        <footer className="mt-10 text-center text-xs text-slate-500">Acceso exclusivo a la empresa contratista autenticada.</footer>
      </div>
    </main>
  );
}

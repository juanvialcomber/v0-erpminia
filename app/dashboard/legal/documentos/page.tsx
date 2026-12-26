'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Clock, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DocumentUpload } from '@/components/documents/document-upload';
import { DocumentList, Document } from '@/components/documents/document-list';
import { DocumentReviewModal, type DocumentReviewDocument } from '@/components/documents/document-review-modal';

interface DocumentStats {
  total: number;
  vigentes: number;
  en_revision: number;
  rechazados: number;
}

interface DocumentSourceError {
  kind: 'unauthorized' | 'forbidden' | 'http_error' | 'network_error' | 'invalid_json' | 'invalid_shape';
  status?: number;
  afterVerified: boolean;
}

const KNOWN_DOCUMENT_STATUSES = new Set<string>([
  'draft',
  'pending_l1',
  'pending_l2',
  'en_revision_l1',
  'en_revision_l2',
  'active',
  'aprobado',
  'rejected',
  'rechazado',
]);

function parseDocumentsPayload(data: unknown): Document[] | null {
  if (!data || typeof data !== 'object') return null;
  const rows = (data as { documents?: unknown }).documents;
  if (!Array.isArray(rows)) return null;
  const total = (data as { total?: unknown }).total;
  if (!Number.isSafeInteger(total) || total !== rows.length) return null;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') return null;
    const item = row as Record<string, unknown>;
    if (typeof item.id !== 'string' || !item.id.trim() || typeof item.status !== 'string') return null;
    if (typeof item.title !== 'string' || typeof item.description !== 'string' ||
        typeof item.category !== 'string' || typeof item.documentType !== 'string') return null;
    if (!KNOWN_DOCUMENT_STATUSES.has(item.status) || seen.has(item.id)) return null;
    seen.add(item.id);
  }
  return rows as Document[];
}

function isDocumentInReview(doc: Document): boolean {
  return doc.status === 'pending_l1' || doc.status === 'pending_l2' ||
    doc.status === 'en_revision_l1' || doc.status === 'en_revision_l2';
}

function computeDocumentStats(docs: Document[]): DocumentStats {
  return {
    total: docs.length,
    vigentes: docs.filter((d) => d.status === 'active' || d.status === 'aprobado').length,
    en_revision: docs.filter(isDocumentInReview).length,
    rechazados: docs.filter((d) => d.status === 'rejected' || d.status === 'rechazado').length,
  };
}

function describeSourceError(error: DocumentSourceError): string {
  const detail =
    error.kind === 'unauthorized'
      ? 'Sesión no autenticada o expirada (401).'
      : error.kind === 'forbidden'
        ? 'Sin permiso para consultar documentos legales (403).'
        : error.kind === 'http_error'
          ? `La fuente respondió con error HTTP ${error.status ?? 'desconocido'}.`
          : error.kind === 'network_error'
            ? 'No se pudo contactar a la fuente de documentos.'
            : error.kind === 'invalid_json'
              ? 'La fuente respondió un JSON inválido.'
              : 'La fuente respondió una estructura de datos no válida.';
  const prefix = error.afterVerified
    ? 'La recarga no pudo confirmar datos nuevos y la evidencia anterior se invalidó. '
    : '';
  return `${prefix}${detail} Esto no significa que no existan documentos.`;
}

export default function DocumentosLegalPage() {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceVerified, setSourceVerified] = useState(false);
  const [sourceError, setSourceError] = useState<DocumentSourceError | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<DocumentReviewDocument | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [stats, setStats] = useState<DocumentStats | null>(null);
  const requestVersion = useRef(0);
  const sourceVerifiedRef = useRef(false);
  const everVerifiedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadDocuments = async () => {
    const version = ++requestVersion.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const afterVerified = everVerifiedRef.current;
    sourceVerifiedRef.current = false;
    setLoading(true);
    setSourceVerified(false);
    setSourceError(null);
    setDocuments([]);
    setStats(null);
    setReviewOpen(false);
    setSelectedDoc(null);

    const failSource = (kind: DocumentSourceError['kind'], status?: number) => {
      if (requestVersion.current !== version) return;
      setSourceError(status === undefined ? { kind, afterVerified } : { kind, status, afterVerified });
    };

    try {
      let response: Response;
      try {
        response = await fetch('/api/legal/documentos', {
          credentials: 'include',
          signal: controller.signal,
        });
      } catch {
        failSource('network_error');
        return;
      }
      if (!response.ok) {
        failSource(response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'http_error', response.status);
        return;
      }
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        failSource('invalid_json');
        return;
      }
      if (requestVersion.current !== version) return;
      const docs = parseDocumentsPayload(data);
      if (!docs) {
        failSource('invalid_shape');
        return;
      }
      setDocuments(docs);
      setStats(computeDocumentStats(docs));
      setSourceError(null);
      everVerifiedRef.current = true;
      sourceVerifiedRef.current = true;
      setSourceVerified(true);
    } finally {
      if (requestVersion.current === version) setLoading(false);
    }
  };

  useEffect(() => {
    void loadDocuments();
    return () => {
      requestVersion.current += 1;
      sourceVerifiedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const handleDelete = async (documentId: string) => {
    if (!sourceVerifiedRef.current) return;
    try {
      const response = await fetch(`/api/documents/delete?id=${documentId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (response.ok && sourceVerifiedRef.current) {
        await loadDocuments();
      }
    } catch (error) {
      console.error('Error eliminando documento:', error);
    }
  };

  const handleView = (document: Document | string) => {
    if (!sourceVerifiedRef.current) return;
    if (typeof document === 'string') {
      const doc = documents.find((d) => d.id === document);
      if (doc) setSelectedDoc(doc);
    } else {
      setSelectedDoc(document);
    }
    setReviewOpen(true);
  };

  const handleApprove = async (documentId: string, observations: string) => {
    if (!sourceVerifiedRef.current) return;
    try {
      const response = await fetch('/api/documents/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          action: 'approve',
          observations,
          reviewLevel: 'L1',
        }),
        credentials: 'include',
      });
      if (response.ok && sourceVerifiedRef.current) {
        await loadDocuments();
      }
    } catch (error) {
      console.error('Error aprobando documento:', error);
    }
  };

  const handleReject = async (documentId: string, observations: string) => {
    if (!sourceVerifiedRef.current) return;
    try {
      const response = await fetch('/api/documents/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          action: 'reject',
          observations,
          reviewLevel: 'L1',
        }),
        credentials: 'include',
      });
      if (response.ok && sourceVerifiedRef.current) {
        await loadDocuments();
      }
    } catch (error) {
      console.error('Error rechazando documento:', error);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-3xl font-bold">Gestión documental legal</h1>
          <p className="mt-2 text-muted-foreground">Gestión de contratos, políticas y documentos legales.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/dashboard/legal/documentos/importar">Cargar documentos</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/dashboard/legal/importar">Cargar desde Excel</Link>
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Acceso rápido al flujo legal</CardTitle>
          <CardDescription>Rutas directas para contratos, documentos y reportes sin salir del módulo.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 md:grid-cols-4">
          <Button asChild variant="outline" className="justify-between">
            <Link href="/dashboard/legal/permisos-licencias">
              Permisos y licencias
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild variant="outline" className="justify-between">
            <Link href="/dashboard/legal/documentos">
              Gestión documental legal
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild variant="outline" className="justify-between">
            <Link href="/dashboard/documentos-gestion/contratos">
              Contratos y seguimiento
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild variant="outline" className="justify-between">
            <Link href="/dashboard/documentos-gestion/reportes">
              Reportes documentales
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between text-sm font-medium">
              <span>Total</span>
              <FileText className="h-4 w-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{sourceVerified && stats ? stats.total : 'No disponible'}</p>
            <p className="text-xs text-muted-foreground">Documentos reales cargados</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between text-sm font-medium">
              <span>Vigentes</span>
              <CheckCircle2 className="h-4 w-4 text-green-500" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-green-500">{sourceVerified && stats ? stats.vigentes : 'No disponible'}</p>
            <p className="text-xs text-muted-foreground">Vigentes</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between text-sm font-medium">
              <span>En revisión</span>
              <Clock className="h-4 w-4 text-yellow-500" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-yellow-500">{sourceVerified && stats ? stats.en_revision : 'No disponible'}</p>
            <p className="text-xs text-muted-foreground">Esperando aprobación</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between text-sm font-medium">
              <span>Rechazados</span>
              <AlertCircle className="h-4 w-4 text-red-500" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-red-500">{sourceVerified && stats ? stats.rechazados : 'No disponible'}</p>
            <p className="text-xs text-muted-foreground">Pendientes de corrección</p>
          </CardContent>
        </Card>
      </div>

      {loading && <p role="status">Verificando documentos...</p>}
      {!loading && !sourceVerified && sourceError && (
        <div role="alert" className="space-y-2 rounded-md border border-border bg-muted/40 p-4">
          <p>{describeSourceError(sourceError)}</p>
          <Button variant="outline" onClick={() => void loadDocuments()}>
            Reintentar
          </Button>
        </div>
      )}
      {sourceVerified && stats?.total === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          Fuente verificada: 0 documentos registrados en Legal.
        </p>
      )}

      <Tabs defaultValue="all" className="space-y-4">
        <TabsList className="border-b-2 border-border bg-muted/60 p-1">
          <TabsTrigger value="all" className="font-medium data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            Todos
          </TabsTrigger>
          <TabsTrigger value="vigentes" className="font-medium data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            Vigentes
          </TabsTrigger>
          <TabsTrigger value="revision" className="font-medium data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            En revisión
          </TabsTrigger>
          <TabsTrigger value="upload" className="font-medium data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            Subir documentos
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all" className="space-y-4">
          {sourceVerified && (
            <DocumentList documents={documents} isLoading={loading} onView={handleView} onDelete={handleDelete} />
          )}
        </TabsContent>

        <TabsContent value="vigentes" className="space-y-4">
          {sourceVerified && (
            <DocumentList
              documents={documents.filter((d) => d.status === 'active' || d.status === 'aprobado')}
              isLoading={loading}
              onView={handleView}
              onDelete={handleDelete}
            />
          )}
        </TabsContent>

        <TabsContent value="revision" className="space-y-4">
          {sourceVerified && (
            <DocumentList
              documents={documents.filter(isDocumentInReview)}
              isLoading={loading}
              onView={handleView}
              onDelete={handleDelete}
            />
          )}
        </TabsContent>

        <TabsContent value="upload" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Subir nuevo documento</CardTitle>
              <CardDescription>Sube contratos, políticas y documentos legales.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-4 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" asChild>
                  <Link href="/dashboard/legal/documentos/importar">Abrir importador dedicado</Link>
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <Link href="/dashboard/legal/importar">Ir al importador tabular</Link>
                </Button>
              </div>
              <DocumentUpload module="legal" category="documentos" onUploadSuccess={loadDocuments} />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <DocumentReviewModal
        document={selectedDoc}
        isOpen={sourceVerified && reviewOpen}
        onClose={() => {
          setReviewOpen(false);
          setSelectedDoc(null);
        }}
        onApprove={handleApprove}
        onReject={handleReject}
        reviewLevel="L1"
      />
    </div>
  );
}

'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useModuleAccess } from '@/hooks/use-module-access';
import { exactLegalContractRows, LEGAL_CONTRACT_CONTROL_PATH, legalContractControlApi, legalContractProjectBack, readLegalContractFocus } from '@/lib/project-control/legal-contract-focus.mjs';
import { ReviewToolbar } from '@/components/operations/review-toolbar';
import { reviewSearch, contractMatches } from '@/lib/operations-review.mjs';
import useSWR from 'swr';
import { Badge } from '@/components/ui/badge';
import { StatePanel } from '@/components/ui/state-panel';

const evidenceText = {
  registered: {
    label: 'Respaldo registrado',
    next: 'Revisa que el archivo corresponda a este contrato antes de dar conformidad.',
  },
  not_registered: {
    label: 'Sin respaldo registrado',
    next: 'Identifica el respaldo de este contrato y solicita su registro por el canal documental de Legal.',
  },
  unverifiable: {
    label: 'Respaldo no verificable',
    next: 'Verifica con Legal la referencia de este contrato antes de solicitar otro respaldo.',
  },
} as const;

type EvidenceStatus = keyof typeof evidenceText;
const readEvidenceStatus = (value: unknown): EvidenceStatus =>
  value === 'registered' || value === 'not_registered' ? value : 'unverifiable';

type ContractItem = {
  id: string;
  contract_number: string | null;
  title: string | null;
  contract_type: string | null;
  status: string | null;
  contractor_name: string | null;
  property_name: string | null;
  project_name: string | null;
  responsible_area: string | null;
  responsible_person: string | null;
  contract_value: number | null;
  currency: string | null;
  paid_amount: number | null;
  paid_percentage: number | null;
  execution_percentage: number | null;
  delta_percentage_points: number | null;
  review_due_date: string | null;
  end_date: string | null;
  compliance_status: string | null;
  compliance_notes: string | null;
  evidence_status?: EvidenceStatus;
  has_evidence: boolean;
  attention_reason: string | null;
};

type Payload = {
  data: ContractItem[];
  coverage?: {available:number;total:number|null;complete:boolean};
  summary: {
    total: number;
    without_financial_comparison?: number;
    without_execution: number;
    payment_ahead_of_execution: number;
    without_evidence: number;
    evidence_unverifiable?: number;
    with_attention: number;
  };
  policy: {
    comparison: string;
    interpretation: string;
    evidence: string;
  };
};

const fetcher = async ([url]:readonly [string,string,string]):Promise<Payload> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw Object.assign(new Error('No se pudo cargar el control contractual'),{status:response.status});
  const payload:Payload=await response.json();
  if(!Array.isArray(payload?.data)||!payload.summary||!payload.policy)throw new Error('Control no verificable');
  return payload;
};

function money(value: number | null, currency: string | null) {
  if(value === null || !Number.isFinite(value)) return "Sin dato";
  if (!currency || !/^[A-Z]{3}$/i.test(currency)) return value.toLocaleString('es-CL') + ' · Moneda sin confirmar';
  try { return new Intl.NumberFormat('es-CL', {
    style: 'currency', currency: currency.toUpperCase(), maximumFractionDigits: currency.toUpperCase()==='CLP'?0:2,
  }).format(value); } catch { return value.toLocaleString('es-CL') + ' · Moneda sin confirmar'; }
}

function percentage(value: number | null) {
  if (value === null || Number.isNaN(value)) return '—';
  return `${value.toFixed(1)}%`;
}

const loading=<StatePanel role="status" tone="loading" title="Cargando control contractual" description="Consultando avance registrado y respaldo documental." />;

export default function ContractControlPage() {
  return <Suspense fallback={loading}><ContractControlWorkspace/></Suspense>;
}

function ContractControlWorkspace(){
  const params=useSearchParams();
  const focus=readLegalContractFocus(new URLSearchParams(params?.toString()));
  const access=useModuleAccess();
  const url=legalContractControlApi(focus);
  const allowed=access.ready&&access.canView('legal_modulo')&&Boolean(access.organizationId&&access.userId);
  const key=params&&url&&allowed?[url,access.organizationId!,access.userId!] as const:null;
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('all');
  const { data, error, isLoading, mutate }=useSWR(key,fetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
  const back=legalContractProjectBack(focus);
  const focused=focus.kind==='contract';
  const returnLink=back?<Link href={back} prefetch={false} className="inline-flex min-h-10 items-center text-sm font-medium underline">Volver al proyecto</Link>:null;
  if(focus.kind==='invalid')return <div className="space-y-3">
    <StatePanel role="alert" tone="error" title="Vínculo contractual inválido" description="No se consultó ningún contrato."/>
    <Link href={LEGAL_CONTRACT_CONTROL_PATH} prefetch={false} className="inline-flex min-h-10 items-center text-sm underline">Abrir control general</Link>
  </div>;
  if(access.error)return <StatePanel role="alert" tone="error" title="No se pudo verificar el acceso a Legal" description="No se consultaron contratos. Recarga para reintentar."/>;
  if(!params||!access.ready||isLoading)return loading;
  if(!allowed||error?.status===401||error?.status===403)return <StatePanel role="alert" tone="error" title="Acceso reservado a Legal" description="No se mostraron contratos ni datos financieros."/>;
  const rows=data&&!error?exactLegalContractRows(data.data,focus):null;
  if(!data||!rows){
    const missing=error?.status===404;
    const cannotVerify=error?.status===503;
    return <div className="space-y-3">{returnLink}
      <StatePanel role="alert" tone="error" title={missing?'Contrato no disponible para esta revisión':cannotVerify?'No se pudo verificar el respaldo contractual':'Control contractual no disponible'}
        description={cannotVerify?'La consulta no pudo confirmarse. Reintenta antes de clasificar el respaldo como faltante.':focused?'No se abrió otro contrato. Vuelve al proyecto para revisar el vínculo.':'No se estiman avances ni pagos faltantes.'}/>
      {!missing?<button type="button" className="min-h-10 rounded-md bg-muted px-3 text-sm" onClick={()=>void mutate()}>Reintentar</button>:null}
    </div>;
  }

  const visible=focused?rows:reviewSearch(rows,query,['contract_number','title','contractor_name','responsible_person','responsible_area']).filter(item=>filter==='evidence'?readEvidenceStatus(item.evidence_status)==='not_registered':filter==='evidence-unverifiable'?readEvidenceStatus(item.evidence_status)==='unverifiable':contractMatches(item,filter));
  return (
    <div className="space-y-5">
      <header className={focused?'space-y-2 rounded-xl bg-card p-4':'border-b border-border/70 pb-4'}>
        {focused?returnLink:null}
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Legal · {focused?'Revisión exacta':'Contratos y contratistas'}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{focused?'Control del contrato':'Control contractual'}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          {focused?'Este registro no acredita conformidad del servicio ni autoriza un pago.':'Avance físico, pagos, evidencia y fechas críticas sobre la misma fuente contractual.'}
        </p>
      </header>

      {!focused&&data.coverage && !data.coverage.complete && <p role="status" className="rounded-md border bg-muted/30 p-3 text-sm">Vista parcial: {data.coverage.available} de {data.coverage.total ?? 'total no confirmado'} contratos. Los indicadores de abajo corresponden a esta selección.</p>}
      {!focused?<><section className="grid overflow-hidden rounded-md border sm:grid-cols-3 xl:grid-cols-7">
        {[
          ['Contratos', data.summary.total],
          ['Sin avance', data.summary.without_execution],
          ['Sin comparación financiera', data.summary.without_financial_comparison ?? 'N/D'],
          ['Pago > avance', data.summary.payment_ahead_of_execution],
          ['Sin respaldo', data.summary.without_evidence],
          ['Respaldo no verificable', data.summary.evidence_unverifiable ?? 'N/D'],
          ['Requieren revisión', data.summary.with_attention],
        ].map(([label, value], index) => (
          <div key={String(label)} className={`px-4 py-3 ${index ? 'border-t sm:border-l sm:border-t-0' : ''}`}>
            <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
            <p className="mt-1 text-xl font-semibold">{value}</p>
          </div>
        ))}
      </section>

      <ReviewToolbar query={query} onQuery={setQuery} placeholder="Contrato, contratista o responsable" filter={filter} onFilter={setFilter}
        options={ [['all','Todos'],['attention','Requieren revisión'],['evidence','Sin respaldo'],['evidence-unverifiable','Respaldo no verificable'],['advance','Sin avance'],['payment','Pago > avance']] }
        count={visible.length} total={rows.length}/></>:null}
      <section aria-label={focused?'Registro del contrato':'Contratos'} className={focused?'overflow-hidden rounded-xl bg-card':'divide-y overflow-hidden rounded-md border'}>
        {visible.length ? visible.map((item) => {
          const status=readEvidenceStatus(item.evidence_status);
          const evidence=evidenceText[status];
          return <article key={item.id} className="p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{item.contract_type || 'Contrato'}</Badge>
                  <Badge variant="outline">{item.status || 'Sin estado'}</Badge>
                  {item.attention_reason ? <Badge variant="secondary">Revisar</Badge> : null}
                  <Badge variant={status==='not_registered'?'destructive':'secondary'}>{evidence.label}</Badge>
                </div>
                <h2 className="mt-2 break-words text-sm font-semibold">{item.title || item.contract_number || 'Contrato sin título'}</h2>
                {focused&&item.contract_number&&item.title?<p className="mt-1 text-xs text-muted-foreground">N.º {item.contract_number}</p>:null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {[item.contractor_name, item.property_name, item.project_name].filter(Boolean).join(' · ') || 'Sin contexto adicional registrado'}
                </p>
                {item.attention_reason ? <p className="mt-2 text-sm">{item.attention_reason}</p> : null}
                {focused?<p className="mt-2 break-words text-sm">{evidence.next}</p>:null}
                <a href={'/dashboard/legal/pagos-facturas?contrato='+encodeURIComponent(item.id)+'#contratos-financieros'} className="mt-2 inline-block text-xs text-primary underline">Consultar respaldo financiero</a>
              </div>

              <div className="shrink-0 text-xs text-muted-foreground md:text-right">
                <p>{item.review_due_date ? `Revisión: ${item.review_due_date}` : 'Sin fecha de revisión'}</p>
                <p className="mt-1">{item.end_date ? `Término: ${item.end_date}` : 'Sin fecha de término'}</p>
                <p className="mt-1">{item.responsible_person || item.responsible_area || 'Responsable no asignado'}</p>
              </div>
            </div>

            <div className={focused?'mt-3 grid gap-3 rounded-lg bg-muted/45 p-3 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-5':'mt-3 grid gap-2 border-t pt-3 text-xs text-muted-foreground md:grid-cols-5'}>
              <p><span className="font-medium text-foreground">Valor</span><br />{money(item.contract_value, item.currency)}</p>
              <p><span className="font-medium text-foreground">Pagado</span><br />{money(item.paid_amount, item.currency)}</p>
              <p><span className="font-medium text-foreground">Pago %</span><br />{percentage(item.paid_percentage)}</p>
              <p><span className="font-medium text-foreground">Avance físico</span><br />{percentage(item.execution_percentage)}</p>
              <p><span className="font-medium text-foreground">Diferencia</span><br />{item.delta_percentage_points === null ? '—' : `${item.delta_percentage_points.toFixed(1)} pp`}</p>
            </div>
          </article>;
        }) : (
          <p className="p-4 text-sm text-muted-foreground">
            {data.data.length ? 'Sin contratos para esta selección.' : 'No hay contratos registrados en la fuente canónica.'}
          </p>
        )}
      </section>

      <section className={focused?'rounded-lg bg-muted/45 p-4':'rounded-md border bg-muted/20 p-4'}>
        <p className="text-sm font-semibold">Regla de lectura</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{data.policy.comparison}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{data.policy.interpretation}</p>
      </section>
    </div>
  );
}

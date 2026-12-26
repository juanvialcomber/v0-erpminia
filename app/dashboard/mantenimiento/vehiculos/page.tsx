'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, RefreshCw, Search, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderEyebrow, PageHeaderTitle } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';
type Vehicle = {
  id: string; code: string | null; name: string | null; model: string | null; type: string | null;
  manufacturer: string | null; plate: string | null; costCenter: string | null; recordedStatus: string | null;
  availability: {state: string; pct: number | null; days: number | null; asOf: string | null};
  preventive: {state: string; overdue: number | null; unknown: number | null; nextHours: number | null};
  calendar: {state: string; overdue: number | null; upcoming: number | null; unknown: number | null; nextDate: string | null};
  openOrders: number | null;
  documents: {state: string; total: number | null; expired: number | null; upcoming: number | null; review: number | null; nextExpiry: string | null};
  meter: {state: string; value: number | null; unit: 'h' | 'km' | null; at: string | null};
  maintenanceEstimate:{state:string;reason:string|null;date:string|null;daysUntil:number|null;ratePerDay:number|null;sampleDays:number|null;spanDays:number|null};
  whatsapp:{state:string; status?:string|null; value?:number|null; unit?:'h'|'km'|null; firstReportedAt?:string;lastReportedAt?:string;messageId?:string;firstMessageId?:string;repeated?:boolean;differences?:string[]};
  reportedEmail: {state:string; reportDate:string|null; unit:'h'|'km'|null; value:number|null; interval:number|null; lastMaintenance:number|null; nextMaintenance:number|null; reportedStatus:string|null; reportedWork:string|null; reportedIssue:string|null; sourceRow:number|null; sourceSheet:string|null; cacheVariance:boolean; remaining:number|null; allReportsOverdue:boolean};
};
type ReviewItem={key:string;kind:'identity'|'source'|'meter'|'plan'|'history';linked:boolean;name:string;mine:string;code:string|null;date:string|null;rowCount:number;reason:string;required:string;sources:{date:string;sheet:string|null;row:number;manifestId:string|null;fileSha256:string}[];whatsappMessageId:string|null;allReportsOverdue:boolean};
type ReviewQueue={state:'complete'|'partial'|'scope_limited';unlinkedRowCount:number|null;items:ReviewItem[]};
type CorrectionEvidence='sender'|'attachment'|'thread_order'|'message_evidence'|'review_receipt'|'exact_pair'|'original_manifest'|'source_completeness';
type CorrectionLineage={state:'complete'|'partial'|'scope_limited';cases:{key:string;name:string;mine:string;date:string;state:'documented_correction'|'candidate_correction'|'identity_conflict'|'reading_conflict'|'report_conflict';identityReviewRequired:boolean;missingEvidence?:CorrectionEvidence[];versions:{manifestId:string;fileSha256:string;sourceSheet:string;sourceRow:number;sentAt:string|null;status:string|null;unit:'h'|'km'|null;meter:number|null;target:number|null;linked:boolean}[]}[]};
type DocumentaryStatus='contradiction'|'identity_pending'|'not_applicable'|'evidence_verified'|'review';
type DocumentaryCounts=Record<DocumentaryStatus,number>;
type DocumentaryQA={state:'complete'|'partial'|'scope_limited';summary:{rowCount:number;documentCount:number;counts:DocumentaryCounts;identityPending:number;originalsPending:number}|null;documents:{key:string;date:string;mine:string;filename:string|null;hash:string;originalVerified:boolean;originalUrl:string|null;rowCount:number;counts:DocumentaryCounts;rows:{sheet:string;row:number;status:DocumentaryStatus;flags:string[];identityPending:boolean}[]}[]};
type Fleet = {
  vehicles: Vehicle[];
  reportedEquipment: Vehicle[];
  reviewQueue: ReviewQueue;
  correctionLineage?: CorrectionLineage;
  documentaryQA?: DocumentaryQA;
  summary: {total: number; availabilityObserved: number | null; preventiveAlerts: number | null; documentAlerts: number | null; vehiclesWithOrders: number | null; meterRecorded: number | null};
  sourceStates: Record<string, string>;
};
type Filter = 'all' | 'attention' | 'unknown' | 'reported';

const fetcher = async (url: string): Promise<Fleet> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(payload?.vehicles) || !Array.isArray(payload?.reportedEquipment) || !payload.summary || !payload.sourceStates || !payload.reviewQueue || !Array.isArray(payload.reviewQueue.items))
    throw new Error(payload?.error || 'No fue posible verificar la flota');
  return payload;
};

const number = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short' });
const day = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', dateStyle: 'short' });
const estimateReason:Record<string,string>={source_unavailable:'Fuente de historial no disponible',same_day_conflict:'Fechas con lecturas contradictorias',no_report:'Sin reporte elegible',cross_source_conflict:'Fuentes contradictorias; verificar antes de estimar',reported_overdue:'Objetivo ya alcanzado según lectura reportada; no se proyecta fecha futura',plan_unverified:'Objetivo e intervalo no verificables',stale_reading:'Última lectura supera 3 días',date_unverified:'Fecha de reporte no verificable',identity_unverified:'Identidad candidata no unívoca',meter_blocked:'Horómetro o lectura no aptos',meter_unit_or_value_conflict:'Unidades o valores incompatibles',insufficient_history:'Faltan 3 fechas distintas y al menos 5 días de historial',latest_evidence_mismatch:'Última lectura no coincide con el historial',regressive_meter:'Lectura regresiva',zero_or_unstable_rate:'Tasa cero o inestable',outside_horizon:'Proyección fuera del horizonte de 90 días'};
const sourceNames: Record<string,string> = { availability:'disponibilidad', preventive:'preventivos por horas', calendar:'preventivos por fecha', orders:'OT', documents:'documentos', runtime:'resumen de horómetro', planningMeter:'lecturas con unidad', reportedEmail:'reportes de correo',whatsapp:'WhatsApp (alcance autorizado)' };

function reportedDue(vehicle:Vehicle){return vehicle.reportedEmail.allReportsOverdue===true||(vehicle.reportedEmail.remaining!==null&&vehicle.reportedEmail.remaining<=0);}
function reportedPlan(vehicle:Vehicle){return vehicle.reportedEmail.remaining!==null;}
function estimatedUpcoming(vehicle:Vehicle){return ['estimate_due','estimate_upcoming'].includes(vehicle.maintenanceEstimate.state);}
function estimateReview(vehicle:Vehicle){return vehicle.maintenanceEstimate.state==='review';}
function reportedReview(vehicle:Vehicle){return vehicle.reportedEmail.state==='conflict'||reportedDue(vehicle)||(vehicle.whatsapp.differences?.length??0)>0||vehicle.whatsapp.state==='conflict'||estimateReview(vehicle);}
function reportedDiscrepancy(vehicle:Vehicle){return vehicle.reportedEmail.state==='conflict'||(vehicle.whatsapp.differences?.length??0)>0||vehicle.whatsapp.state==='conflict'||estimateReview(vehicle);}
function attention(vehicle: Vehicle) {
  return reportedReview(vehicle)||estimatedUpcoming(vehicle)||(vehicle.preventive.overdue ?? 0)>0 || (vehicle.calendar.overdue ?? 0)>0 || (vehicle.calendar.upcoming ?? 0)>0 || (vehicle.documents.expired ?? 0)>0 || (vehicle.documents.upcoming ?? 0)>0 || (vehicle.openOrders ?? 0)>0;
}
function unknown(vehicle: Vehicle) {
  return vehicle.availability.state!=='observed' || vehicle.meter.state!=='recorded' ||
    ['unavailable','review'].includes(vehicle.preventive.state) || ['unavailable','review'].includes(vehicle.calendar.state) || (vehicle.preventive.state==='not_configured'&&vehicle.calendar.state==='not_configured') ||
    ['unavailable','review','not_registered'].includes(vehicle.documents.state) ||
    (vehicle.documents.review ?? 0)>0 || (vehicle.preventive.unknown ?? 0)>0 || (vehicle.calendar.unknown ?? 0)>0 || vehicle.openOrders===null;
}

function Metric({ label, value, detail }: { label: string; value: number | null; detail: string }) {
  return <div className="min-w-0 rounded-lg border bg-card p-3 sm:p-4">
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    <p className="mt-2 text-2xl font-semibold tabular-nums">{value===null?'N/D':number.format(value)}</p>
    <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
  </div>;
}

function ReportedEmailPanel({vehicle}:{vehicle:Pick<Vehicle,'reportedEmail'|'maintenanceEstimate'>}){
  const e=vehicle.reportedEmail;
  return <>{e.state!=='not_reported'?<section className="mt-3 rounded-md border border-amber-500/40 p-3" aria-label="Reporte de correo pendiente de validación">
      <div className="flex flex-wrap gap-2 items-center"><h3 className="text-sm font-semibold">Reportado por correo · pendiente validación</h3><Badge variant="outline">No oficial</Badge></div>
      {e.state==='pending_validation'?<><p className="text-xs text-muted-foreground mt-1">{e.reportDate?day.format(new Date(e.reportDate)):''} · Identidad candidata, no confirmada · Hoja {e.sourceSheet}, fila {e.sourceRow}</p>
      <dl className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">{([['Lectura reportada',e.value],['Intervalo reportado',e.interval],['Última mantención reportada',e.lastMaintenance],['Próxima mantención reportada',e.nextMaintenance]] as const).map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-medium">{value!==null&&e.unit?number.format(value)+' '+e.unit:'N/D'}</dd></div>)}</dl>
      {e.remaining!==null&&e.unit?<p className="mt-2 text-xs font-medium">Saldo reportado recalculado: {number.format(e.remaining)} {e.unit} (no oficial)</p>:null}
      <div className="mt-2 border-t pt-2 text-xs">
        <p className="font-medium">Fecha estimada de mantención (no oficial)</p>
        {vehicle.maintenanceEstimate.date?<><p>{day.format(new Date(vehicle.maintenanceEstimate.date))} · {vehicle.maintenanceEstimate.daysUntil! <= 0?'Fecha estimada alcanzada':vehicle.maintenanceEstimate.daysUntil+' día(s) estimado(s) restantes'}</p><p className="text-muted-foreground">{vehicle.maintenanceEstimate.sampleDays} fechas · {vehicle.maintenanceEstimate.spanDays} días observados · {number.format(vehicle.maintenanceEstimate.ratePerDay!)} {e.unit}/día estimados</p></>:<p className="text-muted-foreground">N/D · {estimateReason[vehicle.maintenanceEstimate.reason||'']||'No hay base suficiente'}</p>}
      </div>
      {e.cacheVariance?<p className="mt-2 text-xs text-muted-foreground">Diferencia de fórmula en origen: saldo recalculado únicamente si el próximo objetivo coincide con última mantención + intervalo.</p>:null}
      {[['Estado reportado',e.reportedStatus],['Trabajo reportado',e.reportedWork],['Observación reportada',e.reportedIssue]].filter(([,v])=>v).map(([label,value])=><p key={label} className="mt-2 text-xs break-words"><span className="font-medium">{label}: </span>{value}</p>)}</>:<p className="mt-1 text-xs text-muted-foreground">{e.state==='conflict'?'Reportes contradictorios de la misma fecha. Requiere revisión.':e.state==='unavailable'?'Fuente de correo no disponible.':'Fecha o respaldo pendiente de comprobación.'}</p>}
      <p className="mt-2 text-xs text-muted-foreground">No modifica lecturas, planes, disponibilidad ni OT oficiales.</p>
    </section>:null}</>;
}
const reviewKinds=[['identity','Identificación pendiente'],['source','Fuentes contradictorias o fechas'],['meter','Lecturas por validar'],['plan','Planes sin respaldo o vencidos reportados'],['history','Historial para estimar']] as const;
const reviewReasonLabels:Record<string,string>={...estimateReason,plate_cc_conflict:'Patente y CC discrepantes',different_equipment:'Equipo o lectura no comparable',grouped_equipment:'Reporte agrupa varios equipos',identity_unconfirmed:'Identidad no inequívoca',annual_without_date:'Mantención anual sin fecha aprobada'};
const correctionLabels:Record<CorrectionLineage['cases'][number]['state'],string>={
  documented_correction:'Corrección documentada en correo · no oficial',
  candidate_correction:'Posible corrección de estado · falta evidencia explícita del correo',
  identity_conflict:'Identidades candidatas incompatibles',
  reading_conflict:'Lecturas contradictorias · no asumir una corrección',
  report_conflict:'Diferencias de reporte · requieren revisión',
};
const correctionEvidenceLabels:Record<CorrectionEvidence,string>={
  sender:'Verificar remitente autenticado en ambos correos.',
  attachment:'Comprobar SHA-256 de ambos adjuntos originales.',
  thread_order:'Confirmar mismo hilo de Gmail y orden temporal de los dos mensajes.',
  message_evidence:'Conservar evidencia íntegra del mensaje que declara la corrección.',
  review_receipt:'Registrar revisión explícita vinculada a ambos documentos y a la fila exacta.',
  exact_pair:'Resolver cuál es el par correcto entre todas las versiones.',
  original_manifest:'Recuperar los manifiestos originales completos.',
  source_completeness:'Completar la consulta de fuentes antes de certificar.',
};
function WorkshopCorrectionReview({lineage,query}:{lineage?:CorrectionLineage;query:string}){
  if(!lineage||lineage.state==='scope_limited')return null;
  const q=query.trim().toLowerCase();
  const visible=lineage.cases.filter(item=>!q||[item.name,item.mine].join(' ').toLowerCase().includes(q));
  return <details className="rounded-md border border-amber-500/40 p-3">
    <summary className="cursor-pointer text-sm font-semibold">Trazabilidad de versiones de taller · {visible.length} coincidencias</summary>
    <div className="mt-3 space-y-3" aria-label="Versiones de reportes de taller">
      <p className="text-xs text-muted-foreground">Comparación de respaldo original por etiqueta, faena, fecha del reporte, hoja y fila. Una coincidencia no confirma que sea el mismo activo. No son nuevos casos de inventario, no se transfiere identidad y ningún reporte reemplaza un dato oficial.</p>
      {lineage.state==='partial'?<p role="status" className="text-sm text-destructive">Evidencia de origen incompleta: no se certifica una corrección.</p>:null}
      {visible.map(item=><article key={item.key} className="rounded-md border bg-muted/30 p-3 space-y-2">
        <h3 className="font-semibold break-words">{item.name} · {item.mine} · {day.format(new Date(item.date))}</h3>
        <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{correctionLabels[item.state]}</p>
        {item.state==='candidate_correction'&&item.missingEvidence?.length?<div className="text-xs space-y-1"><p className="font-medium">Evidencia pendiente</p><ul className="list-disc pl-4 space-y-1">{item.missingEvidence.map(reason=><li key={reason}>{correctionEvidenceLabels[reason]}</li>)}</ul></div>:null}
        {item.identityReviewRequired?<p className="text-xs">Identidad pendiente. No copiar el vínculo de otra versión.</p>:null}
        <div className="grid gap-2 sm:grid-cols-2">
          {item.versions.map((v,i)=><div key={v.manifestId+'-'+v.sourceRow+'-'+v.fileSha256} className="min-w-0 rounded border bg-card p-3 space-y-1 text-xs">
            <h4 className="font-semibold text-sm">{item.state==='documented_correction'?(i===0?'Versión anterior':'Corrección reportada'):'Respaldo '+(i+1)}</h4>
            <p>Fecha del correo: {v.sentAt?new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'}).format(new Date(v.sentAt)):'N/D'}</p>
            <p className="break-words">Estado reportado: {v.status||'N/D'}</p>
            <p>Lectura: {v.meter!==null&&v.unit?number.format(v.meter)+' '+v.unit:'N/D'} · Objetivo: {v.target!==null&&v.unit?number.format(v.target)+' '+v.unit:'N/D'}</p>
            <p>{v.linked?'Identidad candidata':'Sin vínculo canónico'}</p>
            <p className="break-all text-muted-foreground">Hoja {v.sourceSheet}, fila {v.sourceRow} · Manifiesto {v.manifestId} · SHA <span title={v.fileSha256}>{v.fileSha256.slice(0,12)}</span></p>
          </div>)}
        </div>
      </article>)}
      {!visible.length?<p className="text-xs text-muted-foreground">{lineage.state==='partial'?'Sin versiones visibles en las fuentes disponibles.':'No hay versiones contradictorias coincidentes en las fuentes consultadas.'}</p>:null}
    </div>
  </details>;
}
const documentaryLabels:Record<DocumentaryStatus,string>={
  contradiction:'Contradicción',identity_pending:'Identidad pendiente',not_applicable:'No aplica · horómetro',evidence_verified:'Evidencia original verificada',review:'Revisión requerida',
};
const documentaryFlags:Record<string,string>={
  version_conflict:'Versiones incompatibles',meter_blocked:'Medidor reportado no utilizable',invalid_number:'Valor o intervalo inválido',regressive_meter:'Lectura regresiva',
  last_after_current:'Última MP posterior a lectura actual',future_prior_date:'Fecha anterior futura',plan_conflict:'Próxima MP no concilia',identity_conflict:'Identidad contradictoria',
  identity_pending:'Confirmar identidad',annual_meter_not_applicable:'Confirmar fechas de MP anual',missing_fields:'Campos de mantención incompletos',
  reported_review:'Nota de revisión existente',manifest_pending:'Manifiesto no conciliado',original_hash_pending:'Verificar hash del original',
};
function DocumentarySource({doc}:{doc:DocumentaryQA['documents'][number]}){
  const [page,setPage]=useState(0);
  const pageSize=12,totalPages=Math.max(1,Math.ceil(doc.rows.length/pageSize)),current=Math.min(page,totalPages-1);
  return <details className="rounded-md border p-3">
    <summary className="cursor-pointer space-y-1 text-sm font-medium">
      <span className="block break-words">{doc.filename||'Respaldo por localizar'} · {day.format(new Date(doc.date))}</span>
      <span className="block text-xs text-muted-foreground">{doc.mine} · {number.format(doc.rowCount)} filas · SHA {doc.hash.slice(0,12)}</span>
      <span className="flex flex-wrap gap-1">{(Object.keys(documentaryLabels) as DocumentaryStatus[]).filter(key=>doc.counts[key]>0).map(key=><Badge key={key} variant="outline" className={key==='contradiction'?'border-destructive text-destructive':''}>{documentaryLabels[key]} · {doc.counts[key]}</Badge>)}</span>
    </summary>
    <div className="mt-3 space-y-2">
      <p className="text-xs text-muted-foreground">Original: {doc.originalVerified?'hash y remitente acreditados por manifiesto':'verificación pendiente'}. No autoriza lectura oficial, identidad, estado ni plan.</p>
      {doc.originalUrl?<a className="text-sm underline break-words" href={doc.originalUrl} target="_blank" rel="noopener noreferrer">Abrir correo original (requiere acceso al buzón)</a>:null}
      <ul className="divide-y text-xs">
        {doc.rows.slice(current*pageSize,(current+1)*pageSize).map((r,i)=><li key={r.sheet+':'+r.row+':'+i} className="py-2 break-words"><span className="font-medium">{r.sheet} · fila {r.row}</span> · {documentaryLabels[r.status]}{r.identityPending&&r.status!=='identity_pending'?' · identidad pendiente':''}{r.flags.length?<p className="text-muted-foreground">{r.flags.map(flag=>documentaryFlags[flag]||'Revisar respaldo').join(' · ')}</p>:null}</li>)}
      </ul>
      {doc.rows.length<doc.rowCount?<p className="text-xs text-muted-foreground">Referencias visibles: {doc.rows.length}/{doc.rowCount}; revisar las restantes en el original. El total no cambia.</p>:null}
      {totalPages>1?<div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={()=>setPage(current-1)} disabled={current===0}>Anterior</Button><span className="text-xs">{current+1} de {totalPages}</span><Button size="sm" variant="outline" onClick={()=>setPage(current+1)} disabled={current+1>=totalPages}>Siguiente</Button></div>:null}
    </div>
  </details>;
}
function DocumentaryQAReview({qa,query}:{qa?:DocumentaryQA;query:string}){
  const [page,setPage]=useState(0);
  const [filter,setFilter]=useState<DocumentaryStatus|'all'>('all');
  if(!qa||qa.state==='scope_limited')return null;
  if(!qa.summary)return <p role="status" className="rounded-md border border-amber-500/40 p-3 text-sm">QA documental: fuentes incompletas. No se certifican conteos; la bandeja de respaldos sigue disponible.</p>;
  const q=query.trim().toLowerCase();
  const visible=qa.documents.filter(doc=>(filter==='all'||doc.counts[filter]>0)&&(!q||[doc.filename,doc.mine,doc.date].filter(Boolean).join(' ').toLowerCase().includes(q)));
  const pageSize=8,totalPages=Math.max(1,Math.ceil(visible.length/pageSize)),current=Math.min(page,totalPages-1);
  return <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="QA documental de respaldos">
    <h2 className="font-semibold text-lg">QA documental de respaldos</h2>
    <p className="text-sm text-muted-foreground">{number.format(qa.summary.rowCount)} filas de {qa.summary.documentCount} respaldos visibles en el alcance de 30 días. Es revisión documental, no aprobación operativa.</p>
    {qa.state==='partial'?<p role="status" className="text-sm text-amber-700">Hay originales sin conciliar; los conteos corresponden a los respaldos visibles, no certifican cobertura completa.</p>:null}
    <div className="flex flex-wrap gap-2" aria-label="Filtrar clasificación documental">
      <Button size="sm" variant={filter==='all'?'default':'outline'} onClick={()=>{setFilter('all');setPage(0)}} aria-pressed={filter==='all'}>Todos</Button>
      {(Object.keys(documentaryLabels) as DocumentaryStatus[]).map(key=><Button key={key} size="sm" variant={filter===key?'default':'outline'} onClick={()=>{setFilter(key);setPage(0)}} aria-pressed={filter===key} className="h-auto whitespace-normal text-left">{documentaryLabels[key]} · {number.format(qa.summary!.counts[key])}</Button>)}
    </div>
    <p className="text-xs text-muted-foreground">Identidades sin vínculo o bloqueadas: {qa.summary.identityPending} · Filas cuyo original no está acreditado: {qa.summary.originalsPending}. Vínculo candidato no equivale a identidad aprobada.</p>
    <div className="space-y-2">{visible.length?visible.slice(current*pageSize,(current+1)*pageSize).map(doc=><DocumentarySource key={doc.key} doc={doc}/>):<p className="text-sm text-muted-foreground">Sin respaldos coincidentes.</p>}</div>
    {totalPages>1?<div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={()=>setPage(current-1)} disabled={current===0}>Anterior</Button><span className="text-xs">{current+1} de {totalPages}</span><Button size="sm" variant="outline" onClick={()=>setPage(current+1)} disabled={current+1>=totalPages}>Siguiente</Button></div>:null}
  </section>;
}
function ReviewWorklist({queue,query}:{queue:ReviewQueue;query:string}){
  if(queue.state==='scope_limited')return null;
  const q=query.trim().toLowerCase();
  const visible=queue.items.filter(item=>!q||[item.name,item.mine,item.code].filter(Boolean).join(' ').toLowerCase().includes(q));
  return <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Bandeja de revisión de respaldos">
    <h2 className="font-semibold text-lg">Respaldos por completar</h2>
    <p className="text-sm text-muted-foreground">Ventana de reportes de 30 días · {queue.unlinkedRowCount===null?'N/D':number.format(queue.unlinkedRowCount)} filas sin identidad vinculada · {queue.items.length} casos de revisión visibles. No representan activos adicionales ni modifican cifras oficiales.</p>
    {queue.state==='partial'?<p role="status" className="text-sm text-destructive">Fuentes incompletas: la bandeja no certifica que se hayan recuperado todas las excepciones.</p>:null}
    {reviewKinds.map(([kind,label])=>{const rows=visible.filter(item=>item.kind===kind);return <details key={kind} className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-semibold">{label} · {rows.length}</summary>
      <div className="mt-3 space-y-3">{rows.length?rows.map(item=><article key={item.key} className="rounded-md border bg-muted/30 p-3">
        <h3 className="text-sm font-semibold break-words">{item.name}{item.code?' · '+item.code:''}</h3>
        <p className="text-xs text-muted-foreground">{item.mine} · {item.date?day.format(new Date(item.date)):'Sin fecha verificable'} · {item.linked?'Identidad candidata':'Sin vínculo canónico'} · {item.rowCount} fila(s) fuente</p>
        <p className="mt-2 text-sm font-medium">{reviewReasonLabels[item.reason]||'Revisión requerida'}</p>
        {item.allReportsOverdue?<p className="text-sm font-semibold text-amber-700">Todos los reportes válidos indican vencimiento · no oficial. Lecturas/saldo en disputa.</p>:null}
        <p className="text-sm">Falta: {item.required}</p>
        {item.sources.length?<ul className="mt-2 space-y-1 text-xs text-muted-foreground">{item.sources.map((ref,i)=><li key={i} className="break-words">{day.format(new Date(ref.date))} · {ref.sheet} fila {ref.row} · SHA {ref.fileSha256.slice(0,12)} · manifiesto {ref.manifestId}</li>)}</ul>:<p className="mt-2 text-xs text-muted-foreground">Referencia de origen incompleta; localizar el respaldo original.</p>}
        {item.whatsappMessageId?<p className="text-xs text-muted-foreground">WhatsApp asociado: mensaje {item.whatsappMessageId} (no oficial)</p>:null}
      </article>):<p className="text-xs text-muted-foreground">{queue.state==='partial'?'Sin casos visibles en fuentes disponibles.':'Sin casos coincidentes.'}</p>}</div>
    </details>;})}
  </section>;
}
function ReportedEquipmentRow({vehicle}:{vehicle:Vehicle}){
  return <article className="rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold break-words">{vehicle.code || 'Sin código'} · {vehicle.name || 'Equipo sin nombre'}</h3>
      {reportedDue(vehicle)?<Badge variant="outline" className="border-amber-500/60" >{vehicle.reportedEmail.allReportsOverdue?'Todos los reportes válidos indican vencimiento · no oficial':'Vencimiento reportado · no oficial'}</Badge>:null}
      {reportedDiscrepancy(vehicle)?<Badge variant="outline" className="border-amber-500/60">Discrepancia reportada</Badge>:null}
      {estimatedUpcoming(vehicle)?<Badge variant="outline" className="border-amber-500/60">Próxima estimada · hasta 7 días</Badge>:null}
    </div>
    <p className="mt-1 text-xs text-muted-foreground">{[vehicle.manufacturer,vehicle.model,vehicle.costCenter].filter(Boolean).join(' · ')}</p>
    {vehicle.meter.state==='recorded'&&vehicle.meter.value!==null&&vehicle.meter.unit?<p className="mt-2 text-sm">Última lectura registrada: {number.format(vehicle.meter.value)} {vehicle.meter.unit}{vehicle.meter.at?' · '+date.format(new Date(vehicle.meter.at)):''}</p>:null}
    <ReportedEmailPanel vehicle={vehicle}/>
  </article>;
}
function VehicleRow({ vehicle }: { vehicle: Vehicle }) {
  const p=vehicle.preventive, c=vehicle.calendar, d=vehicle.documents, a=vehicle.availability, m=vehicle.meter;
  return <article className="min-w-0 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="break-words font-semibold">{vehicle.code || 'Sin código'} · {vehicle.name || 'Vehículo sin nombre'}</h2>
          {reportedDue(vehicle)?<Badge variant="outline" className="border-amber-500/60" >{vehicle.reportedEmail.allReportsOverdue?'Todos los reportes válidos indican vencimiento · no oficial':'Vencimiento reportado · no oficial'}</Badge>:null}
          {reportedDiscrepancy(vehicle)?<Badge variant="outline" className="border-amber-500/60">Discrepancia reportada</Badge>:null}
          {estimatedUpcoming(vehicle)?<Badge variant="outline" className="border-amber-500/60">{vehicle.maintenanceEstimate.state==='estimate_due'?'Fecha estimada alcanzada':'Próxima estimada · 7 días'}</Badge>:null}
          {attention(vehicle)?<Badge variant="outline" className="text-destructive">Requiere atención</Badge>:null}
        </div>
        <p className="mt-1 break-words text-sm text-muted-foreground">{[vehicle.plate,vehicle.manufacturer,vehicle.model,vehicle.costCenter].filter(Boolean).join(' · ') || 'Identidad complementaria pendiente'}</p>
        <p className="mt-1 text-xs text-muted-foreground">Estado registrado: {vehicle.recordedStatus || 'Sin evidencia de estado'}</p>
      </div>
      <Link href={`/dashboard/mantenimiento/vehiculos/${encodeURIComponent(vehicle.id)}/ficha`} className="inline-flex min-h-10 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline">
        Ver ficha 360 <ArrowRight className="h-4 w-4" aria-hidden="true"/>
      </Link>
    </div>
    <dl className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <div className="min-w-0 rounded-md bg-muted/40 p-3">
        <dt className="text-xs text-muted-foreground">Disponibilidad observada · 30 días</dt>
        <dd className="mt-1 font-semibold">{a.state==='observed' && a.pct!==null?number.format(a.pct)+'%':a.state==='unavailable'?'Fuente no disponible':'Sin evidencia'}</dd>
        {a.state==='observed' && a.asOf?<dd className="mt-1 text-xs text-muted-foreground">{a.days} días con datos · último {day.format(new Date(a.asOf))}</dd>:null}
      </div>
      <div className="min-w-0 rounded-md bg-muted/40 p-3">
        <dt className="text-xs text-muted-foreground">Preventivos por horas y fecha</dt>
        <dd className="mt-1 font-semibold">{p.state==='unavailable'?'Fuente no disponible':p.state==='not_configured'?'Sin plan por horas':(p.overdue??0)>0?`${p.overdue} vencido(s)`:p.state==='review'?'Requiere revisión':'Sin vencidos comprobados'}</dd>
        {p.nextHours!==null?<dd className="mt-1 text-xs text-muted-foreground">Próximo en {number.format(p.nextHours)} h</dd>:null}
        {(p.unknown??0)>0?<dd className="mt-1 text-xs text-muted-foreground">{p.unknown} sin base comprobada</dd>:null}
        <dd className="mt-2 text-xs font-medium">{c.state==='unavailable'?'Calendario no disponible':c.state==='not_configured'?'Sin fechas programadas':(c.overdue??0)>0?`${c.overdue} fecha(s) vencida(s)`:c.state==='review'?'Calendario requiere revisión':(c.upcoming??0)>0?`${c.upcoming} fecha(s) próxima(s)`:'Sin fechas vencidas comprobadas'}</dd>
        {c.nextDate?<dd className="mt-1 text-xs text-muted-foreground">Próxima fecha: {day.format(new Date(c.nextDate))}</dd>:null}
        {(c.unknown??0)>0?<dd className="mt-1 text-xs text-muted-foreground">{c.unknown} sin fecha verificada</dd>:null}
      </div>
      <div className="min-w-0 rounded-md bg-muted/40 p-3">
        <dt className="text-xs text-muted-foreground">OT abiertas</dt>
        <dd className="mt-1 font-semibold">{vehicle.openOrders===null?'Fuente no disponible':vehicle.openOrders}</dd>
      </div>
      <div className="min-w-0 rounded-md bg-muted/40 p-3">
        <dt className="text-xs text-muted-foreground">Documentos registrados</dt>
        <dd className="mt-1 font-semibold">{d.state==='unavailable'?'Fuente no disponible':d.state==='not_registered'?'Sin documentos registrados':(d.expired??0)>0?`${d.expired} vencido(s)`:d.state==='upcoming'?`${d.upcoming} por vencer`:d.state==='review'?'Requiere revisión':'Registrados vigentes'}</dd>
        {d.nextExpiry?<dd className="mt-1 text-xs text-muted-foreground">Próxima vigencia: {date.format(new Date(d.nextExpiry))}</dd>:null}
        {(d.review??0)>0?<dd className="mt-1 text-xs text-muted-foreground">{d.review} sin vigencia aprobada y fechada</dd>:null}
      </div>
      <div className="min-w-0 rounded-md bg-muted/40 p-3">
        <dt className="text-xs text-muted-foreground">Última lectura registrada con unidad</dt>
        <dd className="mt-1 font-semibold">{m.value!==null&&m.unit?number.format(m.value)+' '+m.unit:m.state==='unavailable'?'Fuente no disponible':m.state==='unit_unknown'?'Unidad no verificada':'Sin lectura confiable'}</dd>
        {m.at?<dd className="mt-1 text-xs text-muted-foreground">{date.format(new Date(m.at))}</dd>:null}
      </div>
    </dl>
    <ReportedEmailPanel vehicle={vehicle}/>
    {vehicle.whatsapp.state==='reported'||vehicle.whatsapp.state==='conflict'?<section className="mt-3 rounded-md border p-3" aria-label="Observación WhatsApp no oficial">
      <h3 className="text-sm font-semibold">WhatsApp · reportado, no oficial</h3>
      {vehicle.whatsapp.state==='conflict'?<p className="text-xs">Observaciones simultáneas incompatibles. Requiere revisión.</p>:<>
      <p className="mt-1 text-xs text-muted-foreground">Último mensaje {vehicle.whatsapp.lastReportedAt?date.format(new Date(vehicle.whatsapp.lastReportedAt)):''} · ID {vehicle.whatsapp.messageId}</p>
      {vehicle.whatsapp.repeated?<p className="text-xs text-muted-foreground">Contenido repetido desde {vehicle.whatsapp.firstReportedAt?date.format(new Date(vehicle.whatsapp.firstReportedAt)):''} · No demuestra una lectura nueva.</p>:null}
      <p className="mt-2 text-sm">{vehicle.whatsapp.status||'Estado no indicado'} · {vehicle.whatsapp.value!=null&&vehicle.whatsapp.unit?number.format(vehicle.whatsapp.value)+' '+vehicle.whatsapp.unit:'Sin lectura explícita'}</p>
      {vehicle.whatsapp.differences?.map(d=><p key={d} className="text-xs font-medium text-amber-700">{d} · Contrastar fuentes antes de actuar</p>)}</>}
    </section>:null}
  </article>;
}

export default function VehiclesPage() {
  const { data, error, isLoading, isValidating, mutate } = useSWR<Fleet>('/api/maintenance/fleet-dashboard', fetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState<Filter>('all');
  const filtered=useMemo(()=>{
    const q=query.trim().toLowerCase();
    return (data?.vehicles || []).filter(vehicle=>
      (filter==='all'||(filter==='attention'?attention(vehicle):filter==='reported'?(reportedPlan(vehicle)||reportedReview(vehicle)):unknown(vehicle))) &&
      (!q||[vehicle.code,vehicle.name,vehicle.plate,vehicle.manufacturer,vehicle.model,vehicle.costCenter].filter(Boolean).join(' ').toLowerCase().includes(q)))
      .sort((a,b)=>Number(reportedDue(b))-Number(reportedDue(a))||Number(reportedReview(b))-Number(reportedReview(a))||Number(estimatedUpcoming(b))-Number(estimatedUpcoming(a))||(estimatedUpcoming(a)&&estimatedUpcoming(b)?a.maintenanceEstimate.daysUntil! - b.maintenanceEstimate.daysUntil!:0)||Number(attention(b))-Number(attention(a))||String(a.code||a.name||'').localeCompare(String(b.code||b.name||''),'es'));
  },[data?.vehicles,query,filter]);

  const equipment=useMemo(()=>{const q=query.trim().toLowerCase();return (data?.reportedEquipment||[]).filter(v=>!q||[v.code,v.name,v.manufacturer,v.model,v.costCenter].filter(Boolean).join(' ').toLowerCase().includes(q)).sort((a,b)=>Number(reportedDue(b))-Number(reportedDue(a))||Number(reportedDiscrepancy(b))-Number(reportedDiscrepancy(a))||Number(estimatedUpcoming(b))-Number(estimatedUpcoming(a))||String(a.code||a.name||'').localeCompare(String(b.code||b.name||''),'es'));},[data?.reportedEquipment,query]);
  return <div className="space-y-5">
    <PageHeader>
      <PageHeaderContent>
        <PageHeaderEyebrow>Mantenimiento · Activos móviles</PageHeaderEyebrow>
        <PageHeaderTitle>Flota 360</PageHeaderTitle>
        <PageHeaderDescription>Verifica disponibilidad, mantenimiento y vigencia de documentos desde el maestro de vehículos existente. Las cifras sin respaldo no se muestran como cero.</PageHeaderDescription>
      </PageHeaderContent>
      <PageHeaderActions>
        <Button variant="outline" onClick={()=>void mutate()} disabled={isValidating}><RefreshCw className="h-4 w-4" aria-hidden="true"/>Actualizar</Button>
        <Button asChild><Link href="/dashboard/mantenimiento/vehiculos/importar"><Upload className="h-4 w-4"/>Importar vehículos</Link></Button>
      </PageHeaderActions>
    </PageHeader>
    {error?<StatePanel tone="error" title="No fue posible verificar la flota" description={error.message} actions={<Button variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}/>:null}
    {!error&&isLoading?<StatePanel tone="loading" title="Consultando vehículos y fuentes operacionales"/>:null}
    {!error&&data?<section className="space-y-4" aria-label="Control de flota">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <Metric label="Vehículos canónicos" value={data.summary.total} detail="Maestro activo"/>
        <Metric label="Con disponibilidad observada" value={data.summary.availabilityObserved} detail="Ventana de 30 días"/>
        <Metric label="Con preventivos vencidos" value={data.summary.preventiveAlerts} detail="Vencimientos comprobados"/>
        <Metric label="Con documentos vencidos o próximos" value={data.summary.documentAlerts} detail="Documentos registrados, próximos 30 días"/>
        <Metric label="Con OT abiertas" value={data.summary.vehiclesWithOrders} detail="Órdenes de trabajo registradas"/>
      </div>
      {Object.values(data.sourceStates).includes('unavailable')?<p role="status" className="rounded-md border border-destructive/30 p-3 text-sm">Lectura incompleta: {Object.entries(data.sourceStates).filter(([,state])=>state==='unavailable').map(([key])=>sourceNames[key]||key).join(', ')}. N/D no equivale a cero.</p>:null}
      <p className="text-sm font-medium">Vencidos reportados: {data.vehicles.filter(reportedDue).length} · Discrepancias por revisar: {data.vehicles.filter(reportedDiscrepancy).length} · Próximas estimadas (≤7 días o fecha alcanzada): {data.vehicles.filter(estimatedUpcoming).length} (no oficiales; fuera de indicadores comprobados).</p>
      <p className="text-xs text-muted-foreground">Estimación: mínimo 3 fechas y 5 días, lectura de hasta 3 días, unidad e intervalo consistentes, tasas positivas con variación máxima 3×. Horizonte máximo 90 días; no sustituye un plan aprobado.</p>
      <p className="text-xs text-muted-foreground">La disponibilidad es histórica, no ubicación GPS ni condición instantánea. Documentos vigentes registrados no certifican todos los requisitos de circulación. Los preventivos por kilometraje no se incluyen sin una fuente de vencimientos en km. Se muestran datos conocidos de cada fuente.</p>
      <div className="flex flex-col gap-3 border-b pb-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-wrap gap-2" aria-label="Filtrar vehículos">
          {([['all','Todos'],['attention','Con alertas'],['unknown','Datos pendientes'],['reported','Planes e incidencias reportados']] as const).map(([key,label])=><Button key={key} type="button" size="sm" variant={filter===key?'default':'outline'} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</Button>)}
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true"/>
          <Input aria-label="Buscar código, patente o modelo" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Buscar código, patente, modelo…" className="pl-9"/>
        </div>
      </div>
      <DocumentaryQAReview qa={data.documentaryQA} query={query}/>
      <ReviewWorklist queue={data.reviewQueue} query={query}/>
      <WorkshopCorrectionReview lineage={data.correctionLineage} query={query}/>
      <p className="text-sm text-muted-foreground">{filtered.length} de {data.summary.total} vehículos</p>
      {filtered.length===0?<StatePanel tone="neutral" title={data.summary.total?'Sin coincidencias':'No hay vehículos identificados'} description={data.summary.total?'Prueba otro filtro o búsqueda.':'El maestro canónico no contiene vehículos activos identificados.'}/>:null}
      <div className="space-y-3">{filtered.map(vehicle=><VehicleRow key={vehicle.id} vehicle={vehicle}/>)}</div>
      {data.reportedEquipment.length>0?<section className="space-y-3 border-t pt-5" aria-label="Otros equipos con reportes">
        <h2 className="text-lg font-semibold">Otros equipos con reportes · {data.reportedEquipment.length}</h2>
        <p className="text-xs text-muted-foreground">Equipos canónicos no clasificados como vehículos. No incluidos en los indicadores oficiales de flota.</p>
        <p className="text-sm">Vencidos reportados: {data.reportedEquipment.filter(reportedDue).length} · Discrepancias: {data.reportedEquipment.filter(reportedDiscrepancy).length} · Próximas estimadas: {data.reportedEquipment.filter(estimatedUpcoming).length}</p>
        {equipment.length?equipment.map(vehicle=><ReportedEquipmentRow key={vehicle.id} vehicle={vehicle}/>):<p className="text-sm text-muted-foreground">Sin equipos coincidentes con la búsqueda.</p>}
      </section>:null}
    </section>:null}
  </div>;
}

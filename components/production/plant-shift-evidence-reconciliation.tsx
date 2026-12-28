
'use client';
import { OperationLinks } from '@/components/production/operation-links';
import { filterByReason } from '@/lib/production/plant-evidence-reason-filter.mjs';
import useSWR from 'swr';
import { operationDay, shiftCases } from '@/lib/production/operation-day.mjs';
import { useEffect, useState } from 'react';

type Case={key:string;operationDate:string|null;shift:string|null;status:string;treatedTmsRaw:string|null;
  headGradeRaw:string|null;sourceCount:number;duplicateCount:number;independentSources:number;
  magnitudeAnomaly:boolean;conflictingFields:string[];ocrDisagreementFields:string[];
  hasFormulaError:boolean;structureReview:boolean;
  treatmentReview?:{state:string;candidateTms:number|null;numericValues:number[];invalidReadings:number;distinctPhotoHashes:number;approvedForCanonicalImport:false};
  sourceRefs:Array<{messageId:string;attachmentId:string;rowIndex:number;tableIndex:number;
    treatedTmsRaw:string|null;headGradeRaw:string|null;humidityRaw:string|null;recoveryRaw:string|null;dateResolution:string}>;};
type AlignmentDay={date:string;openingTons:number|null;transportedTons:number|null;consumptionTons:number|null;closingTons:number|null;adjustmentTons:number|null;stockResidualTons:number|null;stockStatus:string|null;observedShifts:number;usableShifts:number;registeredShifts:number;treatedTms:number|null;headGradePct:number|null;state:string};
type Alignment={stockState:string;stockStart:string|null;stockThrough:string|null;stockSource:string|null;evidenceThrough:string|null;stockDays:number;overlapDays:number;completeCandidateDays:number;selectedDate:string|null;daily:AlignmentDay[]};
type Data={summary:{sourceRows:number;reviewCases:number;duplicateCopies:number;conflictingSources:number;
  missingMeasurements:number;missingIdentity:number;magnitudeAnomalies:number;
    ocrDisagreements:number;formulaErrors:number;structureReview:number;
    latestMeasuredDate:string|null;latestCompleteCandidateDate:string|null;latestTemplateDate:string|null};
  items:Case[];canonicalThrough:string|null;stockAlignment?:Alignment;note:string};
const fetcher=async(url:string):Promise<Data>=>{
  const res=await fetch(url,{credentials:'include',cache:'no-store'});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'No fue posible leer la evidencia');
  return data;
};
const status=(s:string)=>({
  needs_review:'Revisar fuente',missing_identity:'Fecha/turno sin resolver',
  conflicting_sources:'Fuentes contradictorias',missing_measurements:'Faltan mediciones',
  magnitude_anomaly:'Magnitud inusual',ocr_disagreement:'Lectura OCR por comprobar',
  source_formula_error:'Fórmula origen con error',structure_review:'Revisar columnas de origen',
  already_canonical:'Ya registrado',
}[s]||'Por revisar');
const fieldLabels:Record<string,string>={
  treatedTms:'Tratado TMS',headGrade:'Ley de cabeza',concentrateGrade:'Ley concentrado',
  tailGrade:'Ley relave',recoveryTheory:'Recuperación teórica',concentrateWet:'Concentrado húmedo',
  humidity:'Humedad',
};
const fieldNames=(fields:string[])=>fields.map(f=>fieldLabels[f]||f).join(', ');
const treatmentStates:Record<string,string>={numeric_conflict:'Valores numéricos distintos: contrastar originales',invalid_only:'Celda no numérica: recuperar imagen',missing:'Sin tonelaje en los respaldos',insufficient_support:'Respaldo insuficiente: recuperar imagen',identity_or_structure:'Fecha, turno o columnas sin resolver',magnitude_anomaly:'Magnitud atípica: revisar imagen',corroborated_despite_invalid:'Candidato corroborado; hay lecturas inválidas',corroborated:'Candidato corroborado',single_source:'Candidato de una foto',registered:'Registrado en producción'};
const amount=(v:number|null)=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('es-CL',{maximumFractionDigits:3}):'Sin dato';
const alignmentStatus:Record<string,string>={
  stock_unavailable:'Stock no disponible o en conflicto',
  outside_stock_period:'Día fuera del corte de stock',
  stock_missing:'Falta consumo informado',
  evidence_missing:'Sin mediciones de turnos',
  review_required:'Turnos incompletos o contradictorios',
  same_day_unverified:'Mismo día · evidencia por validar',
};
function PlantStockAlignment({data, selected, choose}:{data:Alignment; selected:string; choose:(date:string)=>void}){
  const day=data.daily.find(r=>r.date===selected);
  return <div className="border-y p-4 space-y-3" aria-label="Cruce diario Minas–Planta">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-medium">Cruce diario Minas–Planta</h3>
        <p className="text-xs text-muted-foreground mt-1">Stock: {data.stockStart&&data.stockThrough?data.stockStart+' al '+data.stockThrough:'Sin fuente disponible'} · Última medición en evidencia: {data.evidenceThrough||'Sin dato'}</p>
        <p className="text-xs text-muted-foreground mt-1">{data.overlapDays} de {data.stockDays} días del período de stock con consumo informado y evidencia de turnos; {data.completeCandidateDays} con TMS candidatas de ambos turnos.</p></div>
      {selected || data.daily.length ? <label className="text-xs">Fecha de operación
        <select className="ml-2 rounded border bg-background p-2 text-sm" value={selected} onChange={e=>choose(e.target.value)}>
          {!day && <option value={selected}>{selected || 'Seleccionar fecha'}</option>}
          {[...data.daily].reverse().map(r=><option key={r.date} value={r.date}>{r.date}</option>)}
        </select>
      </label>:null}
    </div>
    {selected && <OperationLinks date={selected} from="planta-metalurgia" />}
    {selected && !day && <p role="status" className="text-sm">Sin cruce de stock y turnos para {selected}. Elige otra jornada o revisa las evidencias de abajo.</p>}
    {day?<><p className="text-sm font-medium">{alignmentStatus[day.state]||'Revisar fuentes'}</p>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left">
        <thead><tr className="border-y text-muted-foreground"><th className="py-2 pr-4">Dato del día</th><th className="py-2 pr-4">Planilla stock (t)</th><th className="py-2">Evidencia Planta (no validada)</th></tr></thead>
        <tbody>
          <tr className="border-b"><td className="py-2 pr-4">Saldo inicial</td><td>{amount(day.openingTons)}</td><td>—</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Transporte informado</td><td>{amount(day.transportedTons)}</td><td>Recepción no acreditada</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Consumo / tratamiento</td><td>{amount(day.consumptionTons)}</td><td>{day.treatedTms===null?'Sin total de ambos turnos':amount(day.treatedTms)+' TMS'} · {day.usableShifts}/2 turnos candidatos</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Ley de cabeza ponderada</td><td>—</td><td>{day.headGradePct===null?'Sin dato':amount(day.headGradePct)+' %'}</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Saldo de cierre</td><td>{amount(day.closingTons)}</td><td>—</td></tr>
          <tr className="border-b"><td className="py-2 pr-4">Ajuste de apertura</td><td>{amount(day.adjustmentTons)}</td><td>—</td></tr>
          <tr><td className="py-2 pr-4">Diferencia del balance de stock</td><td>{amount(day.stockResidualTons)}</td><td>Sin diferencia consumo–TMS comparable</td></tr>
        </tbody>
      </table></div>
      <p className="text-xs text-muted-foreground">Turnos registrados: {day.registeredShifts}/2. Las cantidades OCR son candidatas; no se restan de la planilla en t hasta acreditar la misma base de masa y validar las mediciones. El balance de stock no demuestra recepción física.</p>
    </>:<p className="text-sm text-muted-foreground">No hay días con respaldo para cruzar.</p>}
    {data.stockSource?<p className="text-xs text-muted-foreground break-words">Fuente stock: {data.stockSource}.</p>:null}

  </div>;
}
export function PlantShiftEvidenceReconciliation(){
  const {data,error,isLoading}=useSWR<Data>('/api/produccion/planta-metalurgia/turnos-por-revisar',fetcher,{revalidateOnFocus:false});
  const [requested, setRequested] = useState('');
  const [scope, setScope] = useState('all');
  const selected = requested || data?.stockAlignment?.selectedDate || '';
  useEffect(() => {
    const date = operationDay(window.location.search);
    if (date) {
      setRequested(date);
      setScope('day');
      document.getElementById('turnos-revision')?.scrollIntoView({block:'start'});
    }
  }, []);
  function choose(date:string) {
    setRequested(date);
    setScope('day');
    const url = new URL(window.location.href);
    url.searchParams.set('date', date);
    window.history.replaceState(window.history.state, '', url);
  }
  const [reason, setReason] = useState('all');
  const scoped = shiftCases(data?.items ?? [], selected, scope);
  const cases: Case[] = filterByReason(scoped, reason);
  return <section id="turnos-revision" className="scroll-mt-20 min-w-0 rounded-lg border bg-card" aria-label="Turnos pendientes de conciliación">
    <div className="border-b p-4"><h2 className="font-medium">Turnos por revisar</h2>
      <p className="mt-1 text-xs text-muted-foreground">Evidencia de balances recibida por WhatsApp. Sin cambios en la producción oficial.</p>
    </div>
    {isLoading?<p className="p-4 text-sm text-muted-foreground">Conciliando evidencias…</p>:null}
    {error?<p role="alert" className="p-4 text-sm text-destructive">{error.message}</p>:null}
    {data?<div>
      <div className="grid gap-px bg-border sm:grid-cols-4">
        {[
          ['Casos',data.summary.reviewCases],
          ['Duplicados',data.summary.duplicateCopies],
          ['Conflictos entre fuentes',data.summary.conflictingSources],
          ['Lecturas OCR divergentes',data.summary.ocrDisagreements],
          ['Incompletos',data.summary.missingMeasurements+data.summary.missingIdentity],
          ['Columnas por revisar',data.summary.structureReview],
          ['Magnitudes inusuales',data.summary.magnitudeAnomalies],
          ['Errores de fórmula',data.summary.formulaErrors],
        ].map(([name,value])=><div key={name} className="bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{name}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
        </div>)}
      </div>
      <p className="p-4 text-xs leading-5 text-muted-foreground">
        {data.summary.sourceRows} filas fuente. Último turno oficial: {data.canonicalThrough||'Sin dato'}.
        Último turno con tonelaje y ley de cabeza en la fuente: {data.summary.latestCompleteCandidateDate||'Sin dato'}.
        Último dato parcial observado: {data.summary.latestMeasuredDate||'Sin dato'}.
        Las plantillas con filas vacías no actualizan el corte. Las cifras TMS son toneladas secas, no toneladas húmedas.
      </p>
      {data.stockAlignment?<PlantStockAlignment data={data.stockAlignment} selected={selected} choose={choose}/>:null}
      <div className="flex flex-wrap items-center gap-2 p-4 text-xs">
        {([['all','Todos los casos'],['day',selected || 'Jornada'],['unresolved','Sin fecha o turno']] as const).map(([key,label]) =>
          <button key={key} type="button" disabled={key==='day'&&!selected} aria-pressed={scope===key}
            onClick={()=>setScope(key)} className="min-h-10 rounded-md border px-3 aria-pressed:bg-primary aria-pressed:text-primary-foreground">
            {label}
          </button>
        )}
        <label className="flex flex-wrap items-center gap-2">Motivo
          <select value={reason} onChange={event=>setReason(event.target.value)}
            className="min-h-10 max-w-full rounded-md border bg-background px-2">
            <option value="all">Todos</option>
            <option value="conflicting_sources">Conflictos</option>
            <option value="missing_measurements">Mediciones faltantes</option>
            <option value="ocr_disagreement">OCR</option>
            <option value="source_formula_error">Fórmula</option>
            <option value="structure_review">Columnas</option>
          </select>
        </label>
        <span role="status">{cases.length} de {scoped.length} casos del alcance · {data.items.length} en total</span>
      </div>
      {!cases.length && <p className="px-4 pb-4 text-sm">Sin evidencias para esta selección.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead><tr className="border-y text-muted-foreground">
            <th className="px-4 py-2 font-medium">Fecha</th><th className="px-3 py-2 font-medium">Turno</th>
            <th className="px-3 py-2 font-medium">Tratado (TMS)</th><th className="px-3 py-2 font-medium">Ley cabeza</th>
            <th className="px-3 py-2 font-medium">Fuentes</th><th className="px-4 py-2 font-medium">Revisión</th>
          </tr></thead><tbody>{cases.map(r=><tr key={r.key} className="border-b last:border-0">
            <td className="px-4 py-2 tabular-nums">{r.operationDate||'—'}</td>
            <td className="px-3 py-2">{r.shift||'—'}</td>
            <td className="px-3 py-2 tabular-nums">{r.treatmentReview&&r.treatmentReview.state!=='registered'?
              <>{r.treatmentReview.candidateTms===null?'—':amount(r.treatmentReview.candidateTms)}{r.treatmentReview.candidateTms!==null&&<span className="block text-muted-foreground">Candidato</span>}</>:
              r.treatedTmsRaw??'—'}</td>
            <td className="px-3 py-2 tabular-nums">{r.headGradeRaw??'—'}</td>
            <td className="px-3 py-2">{r.sourceCount}
              {r.duplicateCount>0?' ('+r.duplicateCount+' copias)':''}</td>
            <td className="px-4 py-2">
              <span>{status(r.status)}</span>
              {r.treatmentReview&&r.treatmentReview.state!=='registered'&&<p className="mt-1 text-xs text-muted-foreground">
                {treatmentStates[r.treatmentReview.state]||'Revisar tratamiento'}
                {r.treatmentReview.invalidReadings>0?' · '+r.treatmentReview.invalidReadings+' lecturas inválidas':''}
              </p>}
              {r.structureReview?<p className="mt-1 text-xs text-muted-foreground">Columnas ambiguas: cotejar imagen original antes de usar cifras.</p>:null}
              {r.hasFormulaError?<p className="mt-1 text-amber-700 dark:text-amber-400">
                La planilla contiene errores de fórmula; revisar la fuente sin convertirlos a cero.
              </p>:null}
              {r.magnitudeAnomaly?<p className="mt-1 text-amber-700 dark:text-amber-400">
                Variación superior a tres veces la mediana de las TMS reconocidas. Verificar imagen.
              </p>:null}
              <details className="mt-2">
                <summary className="cursor-pointer underline underline-offset-2">Revisar evidencias</summary>
                <div className="mt-2 space-y-2">
                  {r.treatmentReview?.numericValues.length? <p>Lecturas numéricas de TMS: {r.treatmentReview.numericValues.map(amount).join(' · ')}. {r.treatmentReview.distinctPhotoHashes} hashes de fotos con medición. No es una validación oficial.</p>:null}
                  {!r.sourceRefs?.length && <p>Fuente no disponible.</p>}
                  {r.sourceRefs?.map((e,i)=><div key={e.attachmentId+'-'+e.rowIndex+'-'+i}
                    className="rounded border p-2">
                    <p>Mensaje #{e.messageId} · Fila {e.rowIndex+1}</p>
                    <p>TMS: {e.treatedTmsRaw||'Sin dato'} · Ley: {e.headGradeRaw||'Sin dato'} · Recup.: {e.recoveryRaw||'Sin dato'}</p>
                    {e.attachmentId ? <a href={'/api/produccion/whatsapp-evidence/'+encodeURIComponent(e.attachmentId)+'?mode=overview'}
                      target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                      Ver imagen original
                    </a> : <span>Fuente no disponible.</span>}
                  </div>)}
                  {r.conflictingFields.length>0?<p>Fuentes distintas: {fieldNames(r.conflictingFields)}.</p>:null}
                  {r.ocrDisagreementFields.length>0?<p>La misma foto tuvo OCR divergente: {fieldNames(r.ocrDisagreementFields)}.</p>:null}
                </div>
              </details>
            </td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="border-t p-4 text-xs leading-5 text-muted-foreground">{data.note}</p>
    </div>:null}
  </section>;
}

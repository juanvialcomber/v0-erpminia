'use client';

import { useEffect, useState } from 'react';
import { operationDay } from '@/lib/production/operation-day.mjs';
import { OperationLinks } from './operation-links';

type MovementDay = {date:string; rows:number; tons:number|null};
const weight = (value?:number|null) => value == null ? 'Sin dato' : value.toLocaleString('es-CL',{maximumFractionDigits:3}) + ' t';

export function TransportDay({ daily, stock }: {daily:MovementDay[]; stock?:Record<string,number|null>}) {
  const [requested, setRequested] = useState('');
  useEffect(() => { setRequested(operationDay(window.location.search)); }, []);
  const dates = [...new Set([...daily.map(d => d.date), ...Object.keys(stock ?? {})])].sort().reverse();
  const selected = requested || dates[0];
  if (!selected) return null;
  const trip = daily.find(day => day.date === selected);
  function choose(value:string) {
    setRequested(value);
    const url = new URL(window.location.href);
    url.searchParams.set('date', value);
    window.history.replaceState(window.history.state, '', url);
  }
  return <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Transporte diario">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">Transporte de la jornada</h2>
      <label className="text-xs">Fecha de operación
        <select className="ml-2 rounded-md border bg-background p-2 text-sm" value={selected} onChange={e=>choose(e.target.value)}>
          {!dates.includes(selected) && <option value={selected}>{selected}</option>}
          {dates.map(day => <option key={day}>{day}</option>)}
        </select>
      </label>
    </div>
    <dl className="grid gap-3 sm:grid-cols-3" aria-live="polite">
      {[['Planilla de stock', weight(stock?.[selected])], ['Viajes registrados', trip?.rows ?? 'Sin dato'],
        ['Toneladas de los viajes', weight(trip?.tons)]].map(([label,value]) =>
        <div key={label} className="rounded-md bg-muted p-3"><dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    <p className="text-xs text-muted-foreground">{!trip ? 'Sin viajes disponibles en el período consultado para esta fecha. ' :
      trip.tons == null ? 'Falta el peso de al menos un viaje. ' : ''}
      Las dos fuentes se muestran por separado. Ninguna acredita la recepción en Planta.</p>
    <OperationLinks date={selected} from="transporte-mineral" />
  </section>;
}

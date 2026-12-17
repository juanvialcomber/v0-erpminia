import { operationLink } from '@/lib/production/operation-day.mjs';

const areas = [
  ['minas', 'Cierre de Minas'],
  ['planta-metalurgia', 'Turnos de Planta'],
  ['transporte-mineral', 'Transporte'],
] as const;

export function OperationLinks({ date, from }: { date: string; from?: typeof areas[number][0] }) {
  return <nav aria-label={'Revisar jornada ' + date} className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
    {areas.filter(([area]) => area !== from).map(([area, name]) =>
      <a key={area} className="inline-flex min-h-9 items-center font-medium text-primary underline underline-offset-4"
        href={operationLink(date, area)} aria-label={name + ' · ' + date}>{name} →</a>
    )}
  </nav>;
}

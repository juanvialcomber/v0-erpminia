import Link from 'next/link';
import { PROJECT_EVIDENCE_HREF } from '@/lib/project-control/progress-evidence.mjs';
import { ArrowUpRight } from 'lucide-react';
import { DanielReconciliationPanel } from '@/components/project-control/daniel-reconciliation-panel';

const related = [
  [PROJECT_EVIDENCE_HREF,'Evidencia de avance físico'],
  ['/dashboard/finanzas/presupuestos','Presupuestos'],
  ['/dashboard/finanzas/conciliacion-proyectos','Conciliación de costos y compras'],
  ['/dashboard/finanzas/cierre-mensual','Cierre mensual preliminar'],
] as const;

export default function ProjectInvestmentsPage() {
  return <main className="mx-auto w-full max-w-[1360px] space-y-5 px-2 pb-10 pt-2 sm:space-y-6 sm:px-4">
    <header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
      <div className="min-w-0 space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.17em] text-muted-foreground">Finanzas / Cartera</p>
        <h1 className="font-heading text-[clamp(1.75rem,3vw,2.5rem)] font-light leading-tight tracking-tight">Proyectos e inversiones</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Revisa qué partidas del Excel de Daniel tienen respaldo en Ingeniería y cuáles necesitan aclaración.</p>
      </div>
      <p className="rounded-md bg-muted/75 px-3 py-2 text-xs font-medium text-muted-foreground">Sin imputaciones confirmadas</p>
    </header>
    <DanielReconciliationPanel year={2027} area="finance" workspace/>
    <nav aria-label="Flujos financieros relacionados" className="flex flex-wrap gap-x-5 gap-y-2 px-1 text-xs">
      {related.map(([href,label])=><Link key={href} href={href} className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary">
        {label} <ArrowUpRight className="size-3" aria-hidden="true"/>
      </Link>)}
    </nav>
  </main>;
}

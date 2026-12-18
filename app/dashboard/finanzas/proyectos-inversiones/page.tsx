import Link from 'next/link';
import { DanielReconciliationPanel } from '@/components/project-control/daniel-reconciliation-panel';

export default function ProjectInvestmentsPage() {
  return <main className="mx-auto w-full max-w-[1200px] space-y-5 px-4 pb-10 pt-2 sm:px-6">
    <header className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">Finanzas</p>
      <h1 className="text-2xl font-normal tracking-tight sm:text-3xl">Proyectos e inversiones</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Coteja las partidas de Daniel con la cartera de Ingeniería. Las propuestas son de revisión: no crean proyectos ni confirman imputaciones.
      </p>
    </header>
    <DanielReconciliationPanel year={2027} area="finance" workspace/>
    <nav aria-label="Flujos financieros relacionados" className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-primary">
      <Link href="/dashboard/finanzas/presupuestos" className="underline underline-offset-4">Presupuestos</Link>
      <Link href="/dashboard/finanzas/conciliacion-proyectos" className="underline underline-offset-4">Conciliación de costos y compras</Link>
      <Link href="/dashboard/finanzas/cierre-mensual" className="underline underline-offset-4">Cierre mensual preliminar</Link>
    </nav>
  </main>;
}

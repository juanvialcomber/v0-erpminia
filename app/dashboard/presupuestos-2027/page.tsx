import { CanonicalBudgetWorkbook } from '@/components/finance/canonical-budget-workbook';

export default function Presupuestos2027Page() {
  return <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 pb-12">
    <header className="space-y-2"><h1 className="font-heading text-2xl font-light tracking-tight sm:text-3xl">Presupuestos 2027</h1><p className="text-sm text-muted-foreground">Control mensual de costos y respaldo del documento original.</p></header>
    <CanonicalBudgetWorkbook />
  </div>;
}

import { CanonicalBudgetWorkbook } from '@/components/finance/canonical-budget-workbook';

export default function Presupuestos2027Page() {
  return <div className="mx-auto w-full max-w-[1600px] space-y-6 pb-12">
    <header className="space-y-2"><h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Presupuestos 2027</h1><p className="text-sm text-muted-foreground">Documento de presupuesto y seguimiento.</p></header>
    <CanonicalBudgetWorkbook />
  </div>;
}

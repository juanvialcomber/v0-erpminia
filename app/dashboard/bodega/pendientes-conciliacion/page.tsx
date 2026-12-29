'use client';

import Link from 'next/link';
import { BodegaPendingDeliveries } from '@/components/integrations/bodega-pending-deliveries';

export default function PendientesConciliacionPage() {
  return (
    <section className="space-y-5" aria-label="Entregas pendientes de conciliación de Bodega Central">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bodega Central (002) · Seguimiento read-only</p>
        <h1 className="text-2xl font-semibold">Entregas pendientes de conciliación</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Materiales que ya salieron físicamente por un vale aprobado, pero que al entregarse no tenían apertura de stock utilizable en MOTIL.
          La entrega física quedó registrada en la cola de conciliación (<code>warehouse_voucher_stock_reconciliation_queue</code>) y
          <strong> no descontó saldo automáticamente</strong>. Consultar esta página tampoco mueve inventario ni cierra filas de la cola.
        </p>
      </header>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border bg-card p-4 space-y-2">
          <p className="font-medium">1. Revisa qué salió y cuándo</p>
          <p className="text-xs text-muted-foreground">
            Abre el vale enlazado en cada fila. La fecha mostrada es la de registro del vale y el sistema compara su orden con el conteo y la publicación de apertura.
          </p>
          <Link className="inline-block text-xs font-medium text-primary underline" prefetch={false} href="/dashboard/bodega/vales">Ir a vales de consumo</Link>
        </div>
        <div className="rounded-lg border bg-card p-4 space-y-2">
          <p className="font-medium">2. Cuenta el físico que queda hoy</p>
          <p className="text-xs text-muted-foreground">
            Si el material ya salió, el conteo debe reflejar lo que físicamente queda en bodega ahora, no el saldo previo a la entrega. Revisa el aviso de temporalidad antes de abrir.
          </p>
          <Link className="inline-block text-xs font-medium text-primary underline" prefetch={false} href="/dashboard/bodega/conteo-motil">Ir al conteo MOTIL</Link>
        </div>
        <div className="rounded-lg border bg-card p-4 space-y-2">
          <p className="font-medium">3. Abre por el flujo oficial</p>
          <p className="text-xs text-muted-foreground">
            Publica la apertura desde Movimientos con un conteo aprobado. Abrir saldo hoy fija el stock actual de ese material, pero <strong>no cierra por sí solo</strong> las entregas históricas pendientes ni las descuenta retroactivamente.
          </p>
          <Link className="inline-block text-xs font-medium text-primary underline" prefetch={false} href="/dashboard/bodega/movimientos">Ir al libro de movimientos</Link>
        </div>
      </div>

      <div className="rounded-md border border-amber-300 bg-amber-50/60 p-3 text-xs text-amber-950">
        Para evitar doble descuento: nunca registres una segunda salida por la misma entrega física solo porque aparece en esta bandeja. El ajuste o cierre formal de cada registro de conciliación debe seguir un flujo aprobado; esta vista es de seguimiento.
        <div className="mt-2 flex flex-wrap gap-3">
          <Link className="font-medium text-primary underline" prefetch={false} href="/dashboard/bodega/contraste-central">Ver contraste paralelo MOTIL–Laudus</Link>
          <Link className="font-medium text-primary underline" prefetch={false} href="/dashboard/bodega/verificar-stock">Ver comparación Laudus</Link>
        </div>
      </div>

      <BodegaPendingDeliveries />
    </section>
  );
}

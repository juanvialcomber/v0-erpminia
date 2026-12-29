import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('bandeja directa de conciliación reutiliza componente verificado y enlaces oficiales sin escribir stock', () => {
  const page = readFileSync(new URL('../app/dashboard/bodega/pendientes-conciliacion/page.tsx', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../app/dashboard/bodega/layout.tsx', import.meta.url), 'utf8');
  const existing = readFileSync(new URL('../components/integrations/bodega-pending-deliveries.tsx', import.meta.url), 'utf8');

  assert.match(page, /<BodegaPendingDeliveries \/>/);
  assert.match(page, /warehouse_voucher_stock_reconciliation_queue/);
  assert.match(page, /no cierra por sí solo/);
  assert.match(page, /nunca registres una segunda salida/);
  assert.match(page, /href="\/dashboard\/bodega\/conteo-motil"/);
  assert.match(page, /href="\/dashboard\/bodega\/movimientos"/);
  assert.match(page, /href="\/dashboard\/bodega\/vales"/);
  assert.match(page, /href="\/dashboard\/bodega\/contraste-central"/);
  assert.doesNotMatch(page, /method:\s*['"]POST|fetch\(|\.insert\(|\.update\(|\.delete\(/);

  assert.match(layout, /\{ href: '\/dashboard\/bodega\/pendientes-conciliacion', label: 'Pendientes de conciliación' \}/);
  // Reused component already guards Bodega read permissions and opening evidence semantics.
  assert.match(existing, /mode: 'pending_reconciliation'/);
  assert.match(existing, /status === 403/);
});

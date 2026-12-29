import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  summarizeMotilOtDeliveries,
  motilOtDeliveryFor,
  motilDeliveryExceedsRequired,
} from '../lib/bodega/motil-ot-delivery-summary.mjs';

test('suma decimal exacta a 6 decimales sin errores de float y normaliza ceros', () => {
  const s = summarizeMotilOtDeliveries([
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '0.1' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '0.2' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '4.500000' },
  ]);
  assert.equal(motilOtDeliveryFor(s, 'ot-1', 'p-1').quantity, '4.8');
  assert.equal(motilOtDeliveryFor(s, 'ot-1', 'p-1').lineCount, 3);

  const tenths = summarizeMotilOtDeliveries([
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '0.1' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '0.2' },
  ]);
  assert.equal(motilOtDeliveryFor(tenths, 'ot-1', 'p-1').quantity, '0.3');
});

test('aisla OT y producto, ignora ceros sin contarlos y proyecta sin doble suma', () => {
  const s = summarizeMotilOtDeliveries([
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '2.25' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '0.000000' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-2', delivered: '3' },
    { work_order_id: 'ot-2', canonical_product_id: 'p-1', delivered: '9' },
  ]);
  assert.deepEqual(motilOtDeliveryFor(s, 'ot-1', 'p-1'), { quantity: '2.25', lineCount: 1, invalidLineCount: 0 });
  assert.equal(motilOtDeliveryFor(s, 'ot-1', 'p-2').quantity, '3');
  assert.equal(motilOtDeliveryFor(s, 'ot-2', 'p-1').quantity, '9');
  assert.equal(motilOtDeliveryFor(s, 'ot-3', 'p-1'), motilOtDeliveryFor(s, 'ot-3', 'p-1'));
  assert.deepEqual(motilOtDeliveryFor(s, 'ot-sin-retiros', 'p-9'), { quantity: '0', lineCount: 0, invalidLineCount: 0 });

  // Múltiples requisitos de la misma OT+material leen la misma entrada precalculada: no vuelven a sumar.
  const requirements = [{ work_order_id: 'ot-1', canonical_product_id: 'p-1' }, { work_order_id: 'ot-1', canonical_product_id: 'p-1' }];
  const projected = requirements.map((r) => motilOtDeliveryFor(s, r.work_order_id, r.canonical_product_id).quantity);
  assert.deepEqual(projected, ['2.25', '2.25']);
});

test('valores inválidos o con más de 6 decimales no ensucian la suma y quedan contados aparte', () => {
  const s = summarizeMotilOtDeliveries([
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '1.2345678' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '-2' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: 'abc' },
    { work_order_id: 'ot-1', canonical_product_id: 'p-1', delivered: '1.25' },
  ]);
  assert.deepEqual(motilOtDeliveryFor(s, 'ot-1', 'p-1'), { quantity: '1.25', lineCount: 1, invalidLineCount: 3 });
});

test('comparación exacta contra requerido no confunde igualdad ni null', () => {
  assert.equal(motilDeliveryExceedsRequired('4.000001', 4), true);
  assert.equal(motilDeliveryExceedsRequired('4', 4), false);
  assert.equal(motilDeliveryExceedsRequired(null, 4), false);
});

test('contrato read-only, bodega 002, estados válidos y UI honesta en ruta y página', () => {
  const route = readFileSync(new URL('../app/api/bodega/maintenance-supply/route.ts', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../app/dashboard/bodega/materiales-mantenimiento/page.tsx', import.meta.url), 'utf8');
  assert.match(route, /readMotilOtDeliveries/);
  assert.match(route, /eq\('code', '002'\)/);
  assert.match(route, /\.in\('status', \['approved', 'delivered'\]\)/);
  assert.match(route, /delivered:delivered::text/);
  assert.match(route, /motilDeliveredQuantity: motilEntry \? motilEntry\.quantity : null/);
  assert.doesNotMatch(route.slice(route.indexOf('async function readMotilOtDeliveries'), route.indexOf('export async function GET')), /\.insert\(|\.update\(|\.delete\(/);
  assert.match(page, /Entregado por vales MOTIL/);
  assert.match(page, /No se muestra cero como sustituto|no se muestra cero como sustituto/);
  assert.match(page, /Retiro MOTIL supera el requerido de la OT/);
});

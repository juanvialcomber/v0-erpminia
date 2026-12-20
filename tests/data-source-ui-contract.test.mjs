import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const files = [
  '../app/dashboard/compras/page.tsx',
  '../app/dashboard/bodega/page.tsx',
  '../app/dashboard/mantenimiento/equipos/page.tsx',
];

test('Laudus readiness respects each module operational authority', () => {
  for (const path of files) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /useDataSourceStatus/);
    assert.match(source, /sourceStatus\.source\('laudus'/);
    if (path.includes('/bodega/')) {
      assert.match(source, /label: 'Laudus · referencia', state: 'pending'/);
      assert.doesNotMatch(source, /sourceStatus\.state\('laudus'\) === 'updated'/);
    } else {
      assert.match(source, /sourceStatus\.state\('laudus'\) === 'updated'/);
    }
  }
});

test('finance cockpit moves source readiness out of the primary decision surface', () => {
  const source = readFileSync(new URL('../app/dashboard/finanzas/page.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /DataSourceStatusStrip/);
  assert.doesNotMatch(source, /useDataSourceStatus/);
  const history = readFileSync(new URL('../components/finance/finance-history-panel.tsx', import.meta.url), 'utf8');
  assert.ok(source.indexOf('MOTIL · Operación diaria') < source.indexOf('<FinanceHistoryPanel />'));
  assert.match(history, /Información de respaldo/);
  assert.match(history, /\{open&&<div[\s\S]*<LaudusFinanceStatusStrip \/>/);
});

test('source strip can surface freshness and review counts without exposing integration internals', () => {
  const strip = readFileSync(new URL('../components/data/data-source-status-strip.tsx', import.meta.url), 'utf8');
  assert.match(strip, /Actualizado \{formatUpdatedAt/);
  assert.match(strip, /reviewCount/);
  assert.doesNotMatch(strip, /raw_records|payload_hash|external_id|reconciliation_items/);
});

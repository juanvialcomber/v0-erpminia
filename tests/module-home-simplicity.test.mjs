import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const files = {
  compras: await readFile(new URL('../app/dashboard/compras/page.tsx', import.meta.url), 'utf8'),
  finanzas: await readFile(new URL('../app/dashboard/finanzas/page.tsx', import.meta.url), 'utf8'),
  sostenibilidad: await readFile(new URL('../app/dashboard/sostenibilidad/page.tsx', import.meta.url), 'utf8'),
  rrhh: await readFile(new URL('../app/dashboard/rrhh/page.tsx', import.meta.url), 'utf8'),
  mantenimiento: await readFile(new URL('../components/dashboard/maintenance-home.tsx', import.meta.url), 'utf8'),
  produccion: await readFile(new URL('../components/dashboard/produccion-dashboard.tsx', import.meta.url), 'utf8'),
};

test('module homes keep advanced tools behind progressive disclosure', () => {
  assert.match(files.compras, /Fuentes y conciliación/);
  assert.match(files.compras, /Más herramientas/);
  assert.match(files.finanzas, /Evidencia y controles avanzados/);
  assert.match(files.sostenibilidad, /Más herramientas/);
  assert.match(files.mantenimiento, /Más control operativo/);
  assert.match(files.produccion, /Fuentes y novedades operacionales/);
});

test('module homes avoid redundant top-level shortcuts', () => {
  assert.doesNotMatch(files.compras, /Calendario del área →/);
  assert.doesNotMatch(files.rrhh, /Calendario del área →/);
  assert.doesNotMatch(files.mantenimiento, /Esta semana', summary/);
  assert.doesNotMatch(files.mantenimiento, /Aprender', summary/);
});

test('primary summaries stay compact', () => {
  assert.match(files.sostenibilidad, /sm:grid-cols-3/);
  assert.doesNotMatch(files.rrhh, /sm:grid-cols-4/);
  assert.match(files.finanzas, /sm:grid-cols-3/);
});

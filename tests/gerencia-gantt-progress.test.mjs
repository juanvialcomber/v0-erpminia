import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const modelUrl = new URL('../lib/gerencia/gantt-progress.ts', import.meta.url);
const pageUrl = new URL('../app/dashboard/gerencia/avance-gantt/page.tsx', import.meta.url);
const sidebarUrl = new URL('../components/layout/sidebar.tsx', import.meta.url);

test('gantt progress is derived only from verified gates', async () => {
  const source = await readFile(modelUrl, 'utf8');
  assert.match(source, /filter\(\(gate\) => gate\.state === 'verified'\)\.length \* 20/);
  assert.match(source, /if \(!unit\.reviewedAt\) return null/);
  assert.doesNotMatch(source, /partial[^\n]*\*\s*\d+/i);
});

test('gantt dashboard keeps N\/D separate from zero and exposes evidence', async () => {
  const source = await readFile(pageUrl, 'utf8');
  assert.match(source, /sin revisión no se interpreta como 0%/);
  assert.match(source, /progress == null \? 'N\/D'/);
  assert.match(source, /Sin evidencia registrada todavía/);
  assert.match(source, /5 gates × 20%/);
});

test('gerencia can discover the gantt progress dashboard', async () => {
  const source = await readFile(sidebarUrl, 'utf8');
  assert.match(source, /\/dashboard\/gerencia\/avance-gantt/);
  assert.match(source, /roles: \['superadmin','admin','manager'\]/);
  assert.match(source, /label: 'Avance del Gantt'/);
});


test('gantt dashboard is restricted to gerencia and administration roles', async () => {
  const source = await readFile(pageUrl, 'utf8');
  assert.match(source, /\['superadmin','admin','manager'\]\.includes/);
  assert.match(source, /Acceso denegado/);
});

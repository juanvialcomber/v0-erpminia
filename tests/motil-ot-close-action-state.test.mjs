import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { classifyCloseAction } from '../lib/maintenance/close-action-state.mjs';

const ready = {
  canEdit: true,
  canDeclare: true,
  fluidReady: true,
  evidenceReady: true,
  evidenceCount: 1,
  hasError: false,
};
const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('only the assigned mechanic can see an executable close action', () => {
  assert.equal(classifyCloseAction(ready), 'ready');
  assert.equal(classifyCloseAction({ ...ready, canDeclare: false }), 'view_only');
  assert.equal(classifyCloseAction({ ...ready, canEdit: false }), 'view_only');
});

test('photos are optional: mechanic can close with zero, invalid or unread evidence', () => {
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: 0 }), 'ready');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: -1 }), 'ready');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: NaN }), 'ready');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: 2 }), 'ready');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: 0, evidenceReady: false }), 'ready');
});

test('unverified actor permission or fluid read still gates close button state', () => {
  assert.equal(classifyCloseAction({ ...ready, fluidReady: false }), 'loading');
  assert.equal(classifyCloseAction({ ...ready, hasError: true }), 'error');
  assert.equal(classifyCloseAction({ ...ready, hasError: true, canDeclare: false }), 'error');
});

test('close screen offers optional photo upload without gating close on add_photo', () => {
  const ui = read('components/maintenance/progressive-work-order-close-queue.tsx');
  assert.match(ui, /classifyCloseAction\(/);
  assert.match(ui, /fluidClosureData\?\.canDeclare === true/);
  assert.match(ui, /ref=\{evidenceInputRef\}/);
  assert.match(ui, /entry\.evidence_type === 'photo'/);
  assert.doesNotMatch(ui, /closeAction === 'add_photo'/);
  assert.match(ui, /Fotos opcionales: puedes cerrar sin foto\./);
  assert.match(ui, /hasError: Boolean\(fluidClosureError\)/);
  assert.match(ui, /Solo la persona autorizada confirma el cierre/);
  assert.match(ui, /data\?\.directCloseEnabled && data\?\.canEdit/);
  assert.match(ui, /setFluidUsedChoice/);
  assert.match(ui, /fluidWasteChoice/);
});

test('production close authority uses assigned technical close RPC without photo prerequisite', () => {
  const route = read('app/api/maintenance/work-orders/[id]/close/route.ts');
  assert.match(route, /requireAssignedMaintenanceExecution/);
  assert.match(route, /motil_assigned_technical_close_v1/);
  assert.match(route, /executeAtomicClose/);
  const closeMigration = read('supabase/migrations/20261228150954_assigned_timer_execution.sql');
  const closeFn = closeMigration.split('create or replace function public.motil_assigned_technical_close_v1')[1] || '';
  assert.doesNotMatch(closeFn, /work_order_evidence_files/);
  assert.doesNotMatch(closeFn, /fluid_closure_declared/);
});

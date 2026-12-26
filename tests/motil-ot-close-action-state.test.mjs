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

test('mechanic with no photo receives the upload action rather than a failing close', () => {
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: 0 }), 'add_photo');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: -1 }), 'add_photo');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: NaN }), 'add_photo');
  assert.equal(classifyCloseAction({ ...ready, evidenceCount: 2 }), 'ready');
});

test('unverified evidence or identity cannot offer the close button', () => {
  assert.equal(classifyCloseAction({ ...ready, fluidReady: false }), 'loading');
  assert.equal(classifyCloseAction({ ...ready, evidenceReady: false }), 'loading');
  assert.equal(classifyCloseAction({ ...ready, hasError: true }), 'error');
});

test('close screen routes missing-photo action to picker and hides action from unauthorized users', () => {
  const ui = read('components/maintenance/progressive-work-order-close-queue.tsx');
  assert.match(ui, /classifyCloseAction\(/);
  assert.match(ui, /fluidClosureData\?\.canDeclare === true/);
  assert.match(ui, /ref=\{evidenceInputRef\}/);
  assert.match(ui, /entry\.evidence_type === 'photo'/);
  assert.match(ui, /closeAction === 'add_photo'/);
  assert.match(ui, /evidenceInputRef\.current\?\.click\(\)/);
  assert.match(ui, /closeAction !== 'view_only'/);
  assert.match(ui, /closeAction === 'add_photo' \|\| closeAction === 'ready'/);
  assert.match(ui, /Solo la persona autorizada confirma el cierre/);
  assert.match(ui, /setFluidUsedChoice/);
  assert.match(ui, /fluidWasteChoice/);
});

test('backend requires assigned mechanic or exact delegate, photo and a valid fluid declaration', () => {
  const route = read('app/api/maintenance/work-orders/[id]/close/route.ts');
  assert.match(route, /requireAssignedMaintenanceExecution/);
  assert.match(route, /!executionAccess\.ok && !delegated/);
  const atomic=read('docs/production/sql/maintenance-close-atomic-v2.review.sql');
  const preview=read('docs/production/sql/maintenance-close-preview-v1.review.sql');
  assert.match(preview, /v_decl.payload->'evidence_signature' IS DISTINCT FROM v_signature/);
  assert.match(atomic, /e.evidence_type='photo'/);
  assert.match(atomic, /v_photo_count<1/);
  assert.match(route, /executeAtomicClose/);
});

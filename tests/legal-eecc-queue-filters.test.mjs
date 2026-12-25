import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesEeccQueueFilters as matches } from '../lib/eecc-review-queue.mjs';

const current = { empresa_nombre: 'Servicios Núñez SpA', empresa_rut: '12.345.678-K', compliance_period: '2026-12-01' };
const older = { ...current, compliance_period: '2026-11-01' };
const missing = { ...current, compliance_period: null };

test('supplier search accepts accents, multiple terms and formatted RUT', () => {
  assert.equal(matches(current, { query: '  nunez   servicio ' }), true);
  assert.equal(matches(current, { query: '12345678k' }), true);
  assert.equal(matches(current, { query: '12.345.678-K' }), true);
  assert.equal(matches(current, { query: '12345678-5' }), false);
  assert.equal(matches(current, { query: 'Núñez otro' }), false);
});

test('current month is exact and unassigned is separate; defaults preserve history', () => {
  assert.deepEqual([current, older, missing].filter(f => matches(f)), [current, older, missing]);
  assert.deepEqual([current, older, missing].filter(f => matches(f, { period: '2026-12-01', query: 'Núñez' })), [current]);
  assert.deepEqual([current, older, missing].filter(f => matches(f, { unassignedOnly: true, query: 'Núñez' })), [missing]);
});

test('filters use only supplier name, RUT and folder period', () => {
  assert.equal(matches({ ...current, contacto_email: 'otro@ejemplo.invalid' }, { query: 'ejemplo' }), false);
  assert.equal(matches({}, { query: '000000' }), false);
  assert.equal(matches({ ...missing, created_at: '2026-12-01' }, { period: '2026-12-01' }), false);
});

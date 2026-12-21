import test from 'node:test';
import assert from 'node:assert/strict';
import { importCorrectiveRows, readCorrectiveImportStatus } from '../lib/hse/corrective-import.mjs';

const fixture = (overrides = {}) => ({ ncId: 'A', ncNumber: '', actionDescription: 'Revisión', scheduledCompletionDate: '2026-12-21', priority: 'media', status: undefined, ...overrides });
const existing = [{ id: 'record', action_description: 'revision', scheduled_completion_date: '2026-12-21', status: 'verified' }];
const verifiedList = (data) => ({ complete: true, data, total: data.length });
const io = (patch = {}) => ({ resolveNc: (row) => row.ncId || (row.ncNumber === 'case-a' ? 'A' : ''), loadExisting: async () => verifiedList(existing), save: async (_payload, id) => ({ id: id ?? 'new' }), ...patch });

test('a partial or malformed lookup never triggers create', async () => {
  for (const list of [{ complete: false, data: [], total: 3 }, { complete: true, data: [], total: 2 }, null, verifiedList([{ id: 'bad' }])]) {
    let writes = 0;
    const result = await importCorrectiveRows([fixture()], io({ loadExisting: async () => list, save: async () => { writes++; } }));
    assert.equal(result.failed, 1);
    assert.equal(writes, 0);
  }
});
test('reimport matches accents, preserves blank status and skips duplicates across references', async () => {
  const calls = [];
  const result = await importCorrectiveRows([fixture(), fixture({ ncId: '', ncNumber: 'case-a', actionDescription: '  REVISION ' })],
    io({ save: async (payload, id) => { calls.push([payload, id]); return { id }; } }));
  assert.equal(result.updated, 1);
  assert.equal(result.failed, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'record');
  assert.equal(Object.hasOwn(calls[0][0], 'status'), false);
});
test('ambiguous stored rows and unsupported explicit statuses never write', async () => {
  for (const state of ['verificada', 'cerrdao']) assert.equal(readCorrectiveImportStatus(state), null);
  assert.equal(readCorrectiveImportStatus(''), undefined);
  assert.equal(readCorrectiveImportStatus('En progreso'), 'in_progress');
  assert.equal(readCorrectiveImportStatus('Cancelada'), 'cancelled');
  let writes = 0;
  const result = await importCorrectiveRows([fixture(), fixture({ status: null, actionDescription: 'Otra' })], io({
    loadExisting: async () => verifiedList([...existing, { ...existing[0], id: 'other' }]),
    save: async () => { writes++; },
  }));
  assert.equal(result.failed, 2);
  assert.equal(writes, 0);
});
test('an unconfirmed write halts that case, not other verified cases', async () => {
  const calls = [];
  const result = await importCorrectiveRows([fixture(), fixture({ actionDescription: 'Otra' }), fixture({ ncId: 'B', status: 'in_progress' })], io({
    loadExisting: async () => verifiedList([]),
    save: async (payload) => { calls.push(payload.nc_id); if (payload.nc_id === 'A') throw new Error('network'); assert.equal(payload.status, 'in_progress'); return { id: 'b' }; },
  }));
  assert.deepEqual(calls, ['A', 'B']);
  assert.equal(result.created, 1);
  assert.equal(result.failed, 2);
});
test('a header-only file does not report success', async () => {
  assert.equal((await importCorrectiveRows([], io())).failed, 1);
});

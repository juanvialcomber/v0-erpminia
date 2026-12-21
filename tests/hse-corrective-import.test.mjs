import test from 'node:test';
import assert from 'node:assert/strict';
import { importCorrectiveRows, readCorrectiveImportStatus } from '../lib/hse/corrective-import.mjs';

const fixture = (overrides = {}) => ({ ncId: 'A', ncNumber: '', actionDescription: 'Revisión', scheduledCompletionDate: '2026-12-21', priority: 'media', status: undefined, ...overrides });
const existing = [{ id: 'record', action_description: 'revision', scheduled_completion_date: '2026-12-21', status: 'in_progress' }];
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
test('reimport matches accents and preserves blank status', async () => {
  const calls = [];
  const result = await importCorrectiveRows([fixture()],
    io({ save: async (payload, id) => { calls.push([payload, id]); return { id }; } }));
  assert.equal(result.updated, 1);
  assert.equal(result.failed, 0);
  assert.equal(calls[0][1], 'record');
  assert.equal(Object.hasOwn(calls[0][0], 'status'), false);
});
test('duplicate rows are both reported before writing and clean cases continue', async () => {
  const calls = [];
  const result = await importCorrectiveRows([fixture(),
    fixture({ ncId: '', ncNumber: 'case-a', actionDescription: '  REVISION ', status: 'cancelled' }),
    fixture({ ncId: 'B' })], io({
    loadExisting: async () => verifiedList([]),
    save: async (payload) => { calls.push(payload.nc_id); return { id: 'new' }; },
  }));
  assert.deepEqual(calls, ['B']);
  assert.equal(result.failed, 2);
  assert.deepEqual(result.issues.map((issue) => issue.row), [1, 2]);
  assert.ok(result.issues.every((issue) => /filas repetidas/.test(issue.message)));
});
test('row numbers retain blank lines and file-level errors have no row', async () => {
  const blank = fixture({ ncId: '', actionDescription: '', scheduledCompletionDate: '' });
  const result = await importCorrectiveRows([blank, fixture({status: null})], io({
    save: async () => assert.fail('invalid rows must not write'),
  }));
  assert.deepEqual(result.issues.map((issue) => issue.row), [2]);
  assert.equal((await importCorrectiveRows([blank], io())).issues[0].row, null);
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

test('new closure requires a real valid non-future date, not the scheduled date', async () => {
  for (const actualCompletionDate of ['', '2020-02-30', '02/03/2020', '9999-01-01']) {
    const result = await importCorrectiveRows([fixture({ status: 'completed', actualCompletionDate })], io({
      loadExisting: async () => verifiedList([]), save: async () => assert.fail('must not write invalid closure'),
    }));
    assert.equal(result.failed, 1);
  }
  const result = await importCorrectiveRows([fixture({ status: 'completed', actualCompletionDate: '2020-02-29' })], io({
    loadExisting: async () => verifiedList([]), save: async (payload) => {
      assert.equal(payload.status, 'completed');
      assert.equal(payload.actual_completion_date, '2020-02-29');
      assert.equal(payload.scheduled_completion_date, '2026-12-21');
      return { id: 'new' };
    },
  }));
  assert.equal(result.created, 1);
});
test('blank date preserves previously reported date; an open action cannot receive a date', async () => {
  const result = await importCorrectiveRows([fixture({ status: 'completed', actualCompletionDate: '' })], io({
    loadExisting: async () => verifiedList([{ ...existing[0], actual_completion_date: '2020-02-29', status: 'completed' }]),
    save: async (payload, id) => { assert.equal(Object.hasOwn(payload, 'actual_completion_date'), false); return { id }; },
  }));
  assert.equal(result.updated, 1);
  const denied = await importCorrectiveRows([fixture({ status: 'planned', actualCompletionDate: '2020-02-29' })], io({
    save: async () => assert.fail('must not write closure date on open action'),
  }));
  assert.equal(denied.failed, 1);
});
test('verified actions reject changes and same-date reimport never writes', async () => {
  for (const previousDate of ['2020-02-29', null]) {
    const adapter = io({
      loadExisting: async () => verifiedList([{ ...existing[0], status: 'verified', actual_completion_date: previousDate }]),
      save: async () => assert.fail('must not write a verified action'),
    });
    for (const row of [fixture({ actualCompletionDate: '2020-03-01' }), fixture({ status: 'completed' }), fixture({ status: 'planned' })]) {
      assert.equal((await importCorrectiveRows([row], adapter)).failed, 1);
    }
    const same = await importCorrectiveRows([fixture({ actualCompletionDate: previousDate ?? '' })], adapter);
    assert.equal(same.unchanged, 1);
    assert.equal(same.failed, 0);
    assert.equal(same.updated, 0);
  }
});

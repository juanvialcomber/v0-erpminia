import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { loadScopedRoleEscalations } from '../lib/actions/scoped-role-escalations.mjs';

const source = await readFile(new URL('../app/api/actions/inbox/route.ts', import.meta.url), 'utf8');

function mockDb(policyResult, escalationResult = { data: [{ task_key: 'task:1' }], error: null }) {
  const calls = [];
  return {
    calls,
    from(table) {
      const call = { table, filters: [] };
      calls.push(call);
      const result = table === 'operational_task_sla_policies' ? policyResult : escalationResult;
      return {
        select(columns) { call.columns = columns; return this; },
        eq(...args) { call.filters.push(['eq', ...args]); return this; },
        not(...args) { call.filters.push(['not', ...args]); return this; },
        in(...args) { call.filters.push(['in', ...args]); return this; },
        then(resolve) { return Promise.resolve(result).then(resolve); },
      };
    },
  };
}

test('only a verified absence of inbound SLA policies skips the expensive escalation source', async () => {
  const db = mockDb({ data: [], error: null });
  assert.deepEqual(await loadScopedRoleEscalations(db, 'org', 'cargo', 'GERENTE', 'task_key'), { data: [], error: null });
  assert.equal(db.calls.length, 1);
  assert.deepEqual(db.calls[0].filters, [
    ['eq', 'enabled', true], ['eq', 'responsibility', 'owner'],
    ['eq', 'escalation_cargo_name', 'GERENTE'], ['not', 'escalation_hours', 'is', null],
  ]);
});

test('canonical escalation rows stay scoped to authenticated organization and cargo, narrowed by active policies', async () => {
  const db = mockDb({ data: [
    { domain: 'maintenance', severity: 'warning' },
    { domain: 'hse', severity: 'critical' },
    { domain: 'maintenance', severity: 'warning' },
  ], error: null });
  const result = await loadScopedRoleEscalations(db, 'org', 'cargo', 'JEFE', 'task_key');
  assert.deepEqual(result.data, [{ task_key: 'task:1' }]);
  assert.equal(db.calls[1].table, 'role_task_escalations_v1');
  assert.deepEqual(db.calls[1].filters, [
    ['eq', 'organization_id', 'org'], ['eq', 'cargo_id', 'cargo'],
    ['in', 'domain', ['maintenance', 'hse']], ['in', 'severity', ['warning', 'critical']],
  ]);
});

test('policy failure or absent response cannot masquerade as zero', async () => {
  const error = { code: '57014' };
  const db = mockDb({ data: null, error });
  assert.equal((await loadScopedRoleEscalations(db, 'org', 'cargo', 'JEFE', 'task_key')).error, error);
  assert.equal(db.calls.length, 1);
  const missing = mockDb({ data: null, error: null });
  assert.equal((await loadScopedRoleEscalations(missing, 'org', 'cargo', 'JEFE', 'task_key')).error.code, 'POLICY_SOURCE_UNAVAILABLE');
});

test('an escalation timeout remains explicit even when policies are available', async () => {
  const db = mockDb({ data: [{ domain: 'hse', severity: 'warning' }], error: null }, { data: null, error: { code: '57014' } });
  assert.equal((await loadScopedRoleEscalations(db, 'org', 'cargo', 'JEFE', 'task_key')).error.code, '57014');
});

test('route no longer relies on coverage escalation totals and still loads actionable tasks', () => {
  assert.match(source, /loadScopedRoleEscalations\(/);
  assert.doesNotMatch(source, /coverageMissing|Number\(coverage\.escalations/);
  assert.match(source, /const \[actionableResult, escalationResult\] = await Promise\.all/);
  assert.match(source, /escalations:\s*null/);
});

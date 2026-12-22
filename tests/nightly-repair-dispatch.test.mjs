import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dispatchRepairs, findingMarker, issueBody, MOTIL_REPO } from '../scripts/nightly-repair-dispatch.mjs';

const calls = [];
const sha = 'fixture';
const outcomes = { build: 'failure' };
const runUrl = 'https://github.com/example/runs/1';
const base = { repo: MOTIL_REPO, outcomes, sha, runUrl, token: 'fixture', enabled: true };
const mock = () => ({
  listOpenIssues: async () => { calls.push('list'); return []; },
  createIssue: async () => { calls.push('create'); return { number: 1, assignees: [] }; },
  comment: async () => { calls.push('comment'); },
  assignCopilot: async (repo, number, assignment) => {
    assert.equal(repo, MOTIL_REPO);
    assert.equal(assignment.target_repo, MOTIL_REPO);
    assert.equal(assignment.base_branch, 'main');
    calls.push('assign');
  },
});

test('green builds remain silent, even without a token', async () => {
  const result = await dispatchRepairs({ ...base, outcomes: {build: 'success'}, token: null });
  assert.equal(result.action, 'no-findings');
});
test('the default is report-only and never calls GitHub for repair', async () => {
  const result = await dispatchRepairs({ ...base, enabled: undefined, token: null });
  assert.equal(result.action, 'report-only');
});
test('dependency findings never trigger the repair dispatcher', async () => {
  const result = await dispatchRepairs({ ...base, outcomes: {build: 'success', audit: 'failure'} });
  assert.equal(result.action, 'no-findings');
});
test('refuses different repositories and missing token before writes', async () => {
  await assert.rejects(() => dispatchRepairs({ ...base, repo: 'example/other' }), /WRONG_REPOSITORY/);
  await assert.rejects(() => dispatchRepairs({ ...base, token: null, api: mock() }), /TOKEN_REQUIRED/);
  assert.deepEqual(calls, []);
});
test('an opted-in regression opens one issue and assigns only within MOTIL', async () => {
  calls.length = 0;
  const result = await dispatchRepairs({ ...base, api: mock() });
  assert.equal(result.action, 'created-and-assigned');
  assert.deepEqual(calls, ['list', 'create', 'assign']);
  const body = issueBody({ steps: ['build'], sha, runUrl });
  assert.match(body, /pnpm build/);
  assert.match(body, /Do not merge, deploy, mutate production data, apply migrations/);
});
test('a repeated failure reuses the existing issue and does not reassign', async () => {
  calls.length = 0;
  const api = { ...mock(), listOpenIssues: async () => [
    { number: 10, body: findingMarker(['build']), assignees: [{login: 'copilot-swe-agent[bot]'}] },
  ] };
  const result = await dispatchRepairs({ ...base, api });
  assert.equal(result.issueNumber, 10);
  assert.deepEqual(calls, ['comment']);
});
test('GitHub failure is visible and does not count as an assignment', async () => {
  calls.length = 0;
  const api = { ...mock(), assignCopilot: async () => { throw Object.assign(new Error('denied'), {status: 403}); } };
  await assert.rejects(() => dispatchRepairs({ ...base, api }), /denied/);
  assert.deepEqual(calls, ['list', 'create', 'comment']);
});
test('workflow pins the triggering commit and runs only in MOTIL main', () => {
  const yaml = readFileSync(new URL('../.github/workflows/motil-nightly-quality.yml', import.meta.url), 'utf8');
  for (const expected of [
    "timezone: 'America/Santiago'", "cron: '17 22 * * *'", "refs/heads/main",
    'ref: ${{ github.sha }}', 'persist-credentials: false', 'contents: read',
    'http://127.0.0.1:54321', 'pnpm install --frozen-lockfile', 'pnpm build',
    "vars.MOTIL_NIGHTLY_REPAIR_ENABLED == 'true'", 'secrets.MOTIL_NIGHTLY_AGENT_TOKEN',
    'Audit runtime dependencies (report only)',
  ]) assert.ok(yaml.includes(expected), expected);
  assert.equal((yaml.match(/\bsecrets\./g) || []).length, 1);
  assert.doesNotMatch(yaml, /supabase (db push|migration up)|vercel deploy|github\.ref == 'refs\/heads\/preview'/);
});

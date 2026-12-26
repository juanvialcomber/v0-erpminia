import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read('../.github/workflows/motil-nightly-quality.yml');
const scripts = JSON.parse(read('../package.json')).scripts;

test('MOTIL runs exactly once per Chile night, or manually from main', () => {
  assert.equal((workflow.match(/cron:/g) || []).length, 1);
  assert.match(workflow, /cron: '17 0 \* \* \*'/);
  assert.doesNotMatch(workflow,/^\s+timezone:/m);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.repository == 'juanvialcomber\/v0-erpminia' && github\.ref == 'refs\/heads\/main'/);
});

test('nightly QA runs the frozen install and exactly one build with MOTIL lifecycle checks', () => {
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /pnpm install --frozen-lockfile/);
  assert.equal((workflow.match(/run: pnpm build\b/g) || []).length, 1);
  assert.match(scripts.prebuild, /migrations:check/);
  assert.match(scripts.prebuild, /lint:eslint/);
  assert.equal(scripts.postbuild, 'pnpm test && pnpm test:security-coverage');
  assert.match(scripts['test:security-coverage'], /--test-coverage-lines=80/);
  assert.match(scripts['test:security-coverage'], /--test-coverage-functions=80/);
  assert.match(scripts['test:security-coverage'], /--test-coverage-branches=80/);
  assert.match(workflow, /timeout-minutes: 18/);
});

test('QA cannot assign Copilot, access production credentials or publish changes', () => {
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /http:\/\/127\.0\.0\.1:54321/);
  assert.doesNotMatch(workflow, /secrets\.|contents: write|issues: write|pull-requests: write|copilot|vercel deploy|supabase db push|continue-on-error/i);
  assert.match(workflow, /pnpm security:secrets/);
  assert.match(workflow, /pnpm audit --prod --audit-level high/);
});

import { CHECKS, createReport, renderSummary } from '../scripts/motil-nightly-report.mjs';

function env(overrides = {}) {
  return { GITHUB_REPOSITORY: 'juanvialcomber/v0-erpminia', GITHUB_SHA: 'a'.repeat(40),
    GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_EVENT_NAME: 'schedule',
    ...Object.fromEntries(CHECKS.map(([, key]) => [key, 'success'])), ...overrides };
}
test('every existing check is captured exactly once, including public browser QA', () => {
  assert.equal(CHECKS.length, 10);
  assert.equal(new Set(CHECKS.map(([id]) => id)).size, 10);
  for (const [id, key] of CHECKS) {
    assert.match(workflow, new RegExp('id: ' + id + '\\n'));
    assert.ok(workflow.includes(key + ': ${{ steps.' + id + '.outcome }}'));
  }
  assert.match(workflow, /node qa\/playwright\/smoke.cjs/);
  assert.match(workflow, /retention-days: 7/);
  assert.match(workflow, /name: motil-nightly-report/);
  assert.equal((workflow.match(/runs-on:/g) || []).length, 1);
});
test('green receipt is versioned, tied to exact commit and run, no extra secrets', () => {
  const r = createReport(env({ SECRET: 'not-for-output' }), new Date('2026-12-25T12:00:00Z'));
  assert.deepEqual(r.counts, { passed: 10, failed: 0, incomplete: 0 });
  assert.equal(r.outcome, 'passed');
  assert.equal(r.schemaVersion, 1);
  assert.equal(r.commit, 'a'.repeat(40));
  assert.equal(r.runId, '123');
  assert.equal(r.generatedAt, '2026-12-25T12:00:00.000Z');
  assert.equal(r.firstFailure, null);
  assert.ok(!JSON.stringify(r).includes('not-for-output'));
  assert.match(renderSummary(r), /10 pasaron · 0 fallaron · 0 sin completar/);
});
test('failure identifies first failing check and distinguishes skipped browser checks', () => {
  const r = createReport(env({ BUILD_RESULT: 'failure', AUDIT_RESULT: 'skipped', BROWSER_INSTALL_RESULT: 'skipped', CHROMIUM_RESULT: 'skipped', BROWSER_QA_RESULT: 'skipped' }));
  assert.equal(r.firstFailure.id, 'build');
  assert.equal(r.outcome, 'failed');
  assert.deepEqual(r.counts, { passed: 5, failed: 1, incomplete: 4 });
  assert.match(renderSummary(r), /Primero corrige:\*\* Compilación y regresiones/);
});
test('cancelled, missing and unknown outcomes are incomplete, not success', () => {
  for (const value of ['cancelled', 'skipped', '', 'unknown']) {
    const r = createReport(env({ BROWSER_QA_RESULT: value }));
    assert.equal(r.outcome, 'incomplete');
    assert.equal(r.counts.incomplete, 1);
    assert.match(renderSummary(r), /Corrida incompleta/);
  }
});
test('public browser QA failure is an actionable failure, not a green build', () => {
  const r = createReport(env({ BROWSER_QA_RESULT: 'failure', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '2' }));
  assert.equal(r.firstFailure.id, 'browser_qa');
  assert.equal(r.runAttempt, 2);
  assert.match(renderSummary(r), /Manual/);
  assert.match(renderSummary(r), /QA público escritorio y móvil/);
});
test('receipt refuses absent or malformed run identity', () => {
  assert.throws(() => createReport(env({ GITHUB_SHA: 'missing' })), /invalid GitHub run identity/);
  assert.throws(() => createReport(env({ GITHUB_REPOSITORY: 'other/repo' })), /invalid GitHub run identity/);
});

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('entry point writes machine-readable receipt and Spanish job summary for the same run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'motil-nightly-receipt-'));
  const reportPath = join(dir, 'report.json');
  const summaryPath = join(dir, 'summary.md');
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/motil-nightly-report.mjs', import.meta.url))], {
      env: { ...process.env, ...env({ BROWSER_QA_RESULT: 'failure' }), REPORT_PATH: reportPath, GITHUB_STEP_SUMMARY: summaryPath },
    });
    const receipt = JSON.parse(readFileSync(reportPath, 'utf8'));
    const summary = readFileSync(summaryPath, 'utf8');
    assert.equal(receipt.outcome, 'failed');
    assert.equal(receipt.firstFailure.id, 'browser_qa');
    assert.ok(summary.includes(receipt.runUrl));
    assert.ok(summary.includes(receipt.commit));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

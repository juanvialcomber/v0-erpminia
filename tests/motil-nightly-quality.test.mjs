import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read('../.github/workflows/motil-nightly-quality.yml');
const scripts = JSON.parse(read('../package.json')).scripts;

test('MOTIL runs exactly once per Chile night, or manually from main', () => {
  assert.equal((workflow.match(/cron:/g) || []).length, 1);
  assert.match(workflow, /cron: '17 22 \* \* \*'\s+timezone: 'America\/Santiago'/);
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
  assert.equal(scripts.postbuild, 'pnpm test');
  assert.match(workflow, /timeout-minutes: 18/);
});

test('QA cannot assign Copilot, access production credentials or publish changes', () => {
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /http:\/\/127\.0\.0\.1:54321/);
  assert.doesNotMatch(workflow, /secrets\.|contents: write|issues: write|pull-requests: write|copilot|vercel deploy|supabase db push|continue-on-error/i);
  assert.match(workflow, /pnpm security:secrets/);
  assert.match(workflow, /pnpm audit --prod --audit-level high/);
});

function runReport(outcomes = {}) {
  const lines = workflow.match(/      - name: Publish MOTIL diagnosis[\s\S]+?        run: \|\n([\s\S]+)$/)?.[1];
  assert.ok(lines);
  const dir = mkdtempSync(join(tmpdir(), 'motil-nightly-summary-'));
  const result = join(dir, 'summary.md');
  try {
    execFileSync('bash', ['-c', lines.split('\n').map(line => line.replace(/^ {10}/, '')).join('\n')], {
      env: { ...process.env, GITHUB_STEP_SUMMARY: result, GITHUB_EVENT_NAME: 'schedule',
        GITHUB_SHA: '1234567', GITHUB_RUN_ID: '123', CHECKOUT_RESULT: 'success',
        PNPM_RESULT: 'success', NODE_RESULT: 'success', INSTALL_RESULT: 'success',
        SECRET_SCAN_RESULT: 'success', BUILD_RESULT: 'success', AUDIT_RESULT: 'success', ...outcomes },
    });
    return readFileSync(result, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a green nightly report names the commit and links this run', () => {
  const report = runReport();
  assert.match(report, /Programada.*1234567/);
  assert.match(report, /7 pasaron · 0 fallaron · 0 sin completar/);
  assert.match(report, /actions\/runs\/123/);
});

test('a failure points to the first failed check and does not count a skipped audit', () => {
  const report = runReport({ BUILD_RESULT: 'failure', AUDIT_RESULT: 'skipped' });
  assert.match(report, /Primero corrige:\*\* Compilación y regresiones/);
  assert.match(report, /5 pasaron · 1 fallaron · 1 sin completar/);
  assert.match(report, /Dependencias de producción \| No se ejecutó/);
});

test('missing outcomes do not turn a partial run green', () => {
  assert.match(runReport({ AUDIT_RESULT: '' }), /Corrida incompleta/);
  assert.doesNotMatch(runReport({ AUDIT_RESULT: '' }), /No hay una corrección pendiente/);
});

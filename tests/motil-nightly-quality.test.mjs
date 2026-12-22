import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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

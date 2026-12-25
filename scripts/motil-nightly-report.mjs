import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CHECKS = Object.freeze([
  ['checkout', 'CHECKOUT_RESULT', 'Código de main', 'Paso de checkout'],
  ['pnpm', 'PNPM_RESULT', 'Preparar pnpm', 'Paso de instalación de pnpm'],
  ['node', 'NODE_RESULT', 'Preparar Node', 'Paso de instalación de Node'],
  ['install', 'INSTALL_RESULT', 'Dependencias fijadas', 'pnpm install --frozen-lockfile'],
  ['secrets_check', 'SECRET_SCAN_RESULT', 'Secretos en código', 'pnpm security:secrets'],
  ['build', 'BUILD_RESULT', 'Compilación y regresiones', 'pnpm build'],
  ['audit', 'AUDIT_RESULT', 'Dependencias de producción', 'pnpm audit --prod --audit-level high'],
  ['browser_install', 'BROWSER_INSTALL_RESULT', 'Dependencia QA navegador', 'npm ci --prefix qa/playwright --no-audit --no-fund --ignore-scripts'],
  ['chromium', 'CHROMIUM_RESULT', 'Preparar Chromium', './qa/playwright/node_modules/.bin/playwright install --with-deps chromium'],
  ['browser_qa', 'BROWSER_QA_RESULT', 'QA público escritorio y móvil', 'node qa/playwright/smoke.cjs'],
].map(Object.freeze));

const allowed = new Set(['success', 'failure', 'cancelled', 'skipped']);
const repo = 'juanvialcomber/v0-erpminia';

export function createReport(env, now = new Date()) {
  if (env.GITHUB_REPOSITORY !== repo || !/^[a-f0-9]{40}$/i.test(env.GITHUB_SHA ?? '') ||
      !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') || !/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT ?? '') ||
      !['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)) {
    throw new Error('Missing or invalid GitHub run identity');
  }
  const steps = CHECKS.map(([id, key, label, command]) => ({
    id, label, command, outcome: allowed.has(env[key]) ? env[key] : 'not_run',
  }));
  const counts = {
    passed: steps.filter(s => s.outcome === 'success').length,
    failed: steps.filter(s => s.outcome === 'failure').length,
    incomplete: steps.filter(s => !['success', 'failure'].includes(s.outcome)).length,
  };
  const firstFailure = steps.find(s => s.outcome === 'failure') ?? null;
  return {
    schemaVersion: 1, project: 'motil', repository: repo, workflow: 'motil-nightly-quality.yml',
    runId: env.GITHUB_RUN_ID, runAttempt: Number(env.GITHUB_RUN_ATTEMPT),
    commit: env.GITHUB_SHA, trigger: env.GITHUB_EVENT_NAME, generatedAt: now.toISOString(),
    runUrl: 'https://github.com/' + repo + '/actions/runs/' + env.GITHUB_RUN_ID,
    outcome: counts.failed ? 'failed' : counts.incomplete ? 'incomplete' : 'passed',
    counts, firstFailure, steps,
  };
}

export function renderSummary(report) {
  const labels = { success: 'Pasó', failure: 'Falló', cancelled: 'Cancelado', skipped: 'No se ejecutó', not_run: 'No se ejecutó' };
  const trigger = report.trigger === 'schedule' ? 'Programada' : 'Manual';
  const lines = [
    '## MOTIL · Chequeo nocturno', '',
    '**Ejecución:** ' + trigger + ' · **Commit:** `' + report.commit + '`', '',
    '| Chequeo | Resultado | Dónde revisar |', '| --- | --- | --- |',
    ...report.steps.map(s => '| ' + s.label + ' | ' + labels[s.outcome] + ' | `' + s.command + '` |'),
    '', '**Resultado:** ' + report.counts.passed + ' pasaron · ' + report.counts.failed + ' fallaron · ' + report.counts.incomplete + ' sin completar.', '',
  ];
  if (report.firstFailure) lines.push('**Primero corrige:** ' + report.firstFailure.label + '. Revisa `' + report.firstFailure.command + '` en el log antes de repetir.');
  else if (report.outcome === 'incomplete') lines.push('**Corrida incompleta:** no equivale a un resultado verde. Revisa los pasos sin completar.');
  else lines.push('No hay una corrección pendiente en los chequeos ejecutados.');
  lines.push('', '[Abrir logs de esta corrida](' + report.runUrl + ')', '');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.REPORT_PATH || !process.env.GITHUB_STEP_SUMMARY) throw new Error('Missing report destinations');
  const report = createReport(process.env);
  // Only allowlisted step outcomes and run metadata, never logs, credentials or environment dumps.
  writeFileSync(process.env.REPORT_PATH, JSON.stringify(report, null, 2) + '\n');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderSummary(report));
}

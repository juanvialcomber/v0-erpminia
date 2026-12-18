import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const page = readFileSync(new URL('../app/dashboard/legal/page.tsx', import.meta.url), 'utf8');

test('Legal keeps observed priorities ahead of source material', () => {
  assert.ok(page.indexOf('aria-labelledby="now-title"') < page.indexOf('<CanonicalWorkbookReview legalPilotOnError />'));
  assert.ok(page.indexOf('legal-exceptions') < page.indexOf('Proyectos y antecedentes'));
  assert.match(page, /<SharedProjectPortfolio legalReview \/>/);
  assert.match(page, /href=\{item\.source_href\}/);
});

test('Legal identifies partial and unavailable sources without declaring clearance', () => {
  assert.match(page, /const summary = inboxError \? undefined/);
  assert.match(page, /en fuentes disponibles/);
  assert.match(page, /Vista parcial de pendientes/);
  assert.match(page, /partial \? 'Sin asuntos detectados en las fuentes que respondieron\.'/);
  assert.match(page, /notificationError \? 'Confirmaciones no disponibles'/);
  assert.match(page, /carpetas en revisión/);
  assert.match(page, /proveedores sin carpeta del mes/);
});

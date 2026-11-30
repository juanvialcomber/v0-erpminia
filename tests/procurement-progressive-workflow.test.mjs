import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import fs from 'node:fs';

const ui = fs.readFileSync('components/procurement/progressive-procurement-workflow.tsx', 'utf8');
const page = fs.readFileSync('app/dashboard/compras/flujo/page.tsx', 'utf8');

test('procurement workflow exposes one explicit next action', () => {
  assert.match(ui, /Siguiente acción/);
  assert.match(ui, /nextActionControl/);
  assert.match(ui, /Revisar adjudicación/);
  assert.match(ui, /Revisar decisión/);
  assert.match(ui, /Registrar recepción/);
  assert.match(ui, /Solicitar cotización/);
  assert.match(ui, /Continuar a factura/);
});

test('procurement progression continues into invoice and payment controls', () => {
  assert.match(ui, /Solicitud → Cotización → OC → Recepción → Factura → Pago/);
  assert.match(ui, /\/dashboard\/compras\/facturas/);
  assert.match(ui, /\/dashboard\/finanzas\/pagos/);
  assert.match(ui, /three-way match/);
});

test('progressive workflow uses the operational API except for canonical award decision', () => {
  assert.match(ui, /action: 'create_request'/);
  assert.match(ui, /action: 'create_quotation'/);
  assert.match(ui, /action: 'receive_purchase_order'/);
  assert.doesNotMatch(ui, /action: 'award_quotation'/);
  assert.match(ui, /openAwardDecision/);
  assert.match(ui, /document\.getElementById\('procurement-award-decision'\)/);
  assert.match(page, /AwardEvidencePanel/);
  assert.match(page, /ProgressiveProcurementWorkflow/);
});

test('compras flow starts from real OT supply needs before the generic procurement workflow', () => {
  assert.match(page, /OpenSupplyNeeds/);
  const needIndex = page.indexOf('<OpenSupplyNeeds');
  const workflowIndex = page.indexOf('<ProgressiveProcurementWorkflow');
  assert.ok(needIndex >= 0, 'OpenSupplyNeeds must render');
  assert.ok(workflowIndex > needIndex, 'OT supply needs must appear before the generic workflow');
});

test('OT reception preserves physical, rejected and accepted quantities before the RPC', async () => {
  const source = await readFile(new URL('../components/procurement/open-supply-needs.tsx', import.meta.url), 'utf8');
  assert.match(source, /quantity_rejected = Number\(rejectedReceipts\[line\.id\] \|\| 0\)/);
  assert.match(source, /quantity_accepted: quantity_received - quantity_rejected/);
  assert.match(source, /line\.quantity_rejected < 0 \|\| line\.quantity_rejected > line\.quantity_received/);
  assert.match(source, /notes: receiptNotes\.trim\(\) \|\| null/);
  assert.match(source, /step="0\.000001"/);
});

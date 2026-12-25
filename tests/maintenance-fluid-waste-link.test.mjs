import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const fluidsApi = fs.readFileSync('app/api/maintenance/work-orders/[id]/fluids/route.ts','utf8');
const fluidSql = fs.readFileSync('docs/production/sql/maintenance-fluid-writers-v2.review.sql','utf8');
const wasteApi = fs.readFileSync('app/api/maintenance/waste/route.ts','utf8');
const fluidsUi = fs.readFileSync('components/maintenance/work-order-fluid-usage-panel.tsx','utf8');
const wasteUi = fs.readFileSync('components/maintenance/maintenance-waste-register.tsx','utf8');

test('fluid usage can create one explicitly reported linked waste record using event evidence', () => {
  assert.match(fluidsApi,/motil_record_fluid_usage_v2/);
  assert.match(fluidSql,/recovered_waste_liters/);
  assert.match(fluidSql,/'source_fluid_usage_id',u\.id/);
  assert.match(fluidSql,/'waste_generated'/);
  assert.match(fluidSql,/'linkedWasteCreated',v\.id IS NOT NULL/);
  assert.match(fluidsApi,/wasteByUsage/);
});

test('waste quantity is never inferred from fluid input quantity', () => {
  assert.match(fluidsUi,/No se infiere desde los litros cargados/);
  assert.match(fluidSql,/recovered:=nullif\(btrim\(p_input->>'recovered_waste_liters'\)/);
  assert.doesNotMatch(fluidSql,/recovered\s*:=\s*liters/);
  assert.match(fluidSql,/wastename,'to_classify',recovered,'L'/);
});

test('linked waste remains visible in both lubrication and waste surfaces without schema migration', () => {
  assert.match(fluidsUi,/Residuo vinculado/);
  assert.match(wasteApi,/from_lubrication/);
  assert.match(wasteApi,/source_fluid_usage_id/);
  assert.match(wasteUi,/Desde lubricación/);
  assert.doesNotMatch(wasteApi,/source_fluid_usage_id\s*,/);
});

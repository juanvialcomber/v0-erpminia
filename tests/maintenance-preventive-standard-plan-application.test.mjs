import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const preventiveApi = fs.readFileSync('app/api/maintenance/preventive-hours/route.ts', 'utf8');
const planApi = fs.readFileSync('app/api/maintenance/work-orders/[id]/standard-plan/route.ts', 'utf8');
const panel = fs.readFileSync('components/maintenance/work-order-standard-plan-panel.tsx', 'utf8');
const detail = fs.readFileSync('components/maintenance/work-order-detail.tsx', 'utf8');
const apply = fs.readFileSync('lib/maintenance/apply-standard-job-plan.ts', 'utf8');
const generator=fs.readFileSync('docs/production/sql/maintenance-preventive-generation-v1.review.sql','utf8');
const transport=fs.readFileSync('lib/maintenance/generate-preventive-preview.ts','utf8');
const applySql=fs.readFileSync('docs/production/sql/maintenance-standard-plan-apply-v1.review.sql','utf8');

test('preventive planning applies only an active approved standard plan for the same schedule', () => {
  assert.match(preventiveApi,/generatePreventivePreview\(context,scheduleId,null,true\)/);
  assert.match(generator,/preventive_schedule_id=p_schedule AND status='active' FOR UPDATE/);
  assert.match(generator,/plan\.status IS DISTINCT FROM 'approved'/);
  assert.match(generator,/plan\.canonical_asset_id<>v_asset_id/);
  assert.match(generator,/motil_apply_standard_plan_preview_v1\(p_org,outid,plan\.id,p_actor\)/);
});
test('existing generated preventive OT receives a new approved plan only under parent lock', () => {
  const ot=generator.indexOf('WHERE id=first_pointer AND organization_id=p_org FOR UPDATE');
  const schedule=generator.indexOf('WHERE id=p_schedule AND organization_id=p_org FOR UPDATE',ot);
  assert.ok(ot>=0&&schedule>ot);
  assert.match(generator,/s\.generated_work_order_id IS DISTINCT FROM first_pointer/);
  assert.match(generator,/existing:=true;outid:=w\.id/);
  assert.match(generator,/PREVENTIVE_CYCLE_UNCHANGED/);
});
test('new preventive OT and approved plan requirements are created in one RPC without fallback', () => {
  assert.match(transport,/motil_generate_preventive_preview_v1/);
  assert.match(transport,/motil_preventive_generation_preview_ready_v1/);
  assert.match(generator,/INSERT INTO public\.maintenance_work_orders/);
  assert.match(generator,/motil_apply_standard_plan_preview_v1/);
  assert.match(generator,/standardPlanApplied/);
  assert.doesNotMatch(preventiveApi,/applyApprovedPlanIfAvailable|plan_due_hour_preventive_work_order_v1/);
});
test('standard plan application preserves existing material requirements', () => {
  assert.match(apply,/motil_standard_plan_apply_preview_ready_v1/);
  assert.match(apply,/motil_apply_standard_plan_preview_v1/);
  assert.match(applySql,/motil_lock_execution_writer_v1\(p_org,p_ot\)/);
  assert.match(applySql,/NOT EXISTS\(SELECT 1 FROM public\.work_order_material_requirements r WHERE r\.organization_id=p_org AND r\.work_order_id=p_ot AND r\.canonical_product_id=pm\.canonical_product_id\)/);
  assert.doesNotMatch(applySql,/UPDATE public\.work_order_material_requirements/);
  assert.match(apply, /createdRequirements/);
});

test('work order standard plan endpoint is maintenance authorized and tenant scoped', () => {
  assert.match(planApi, /MODULE_KEYS\.MANT_OPERACIONES/);
  assert.match(planApi, /eq\('organization_id', context\.organizationId\)/);
  assert.match(planApi, /work_order_id/);
  assert.match(planApi, /maintenance_standard_job_plan_steps/);
  assert.match(planApi, /maintenance_standard_job_plan_materials/);
});

test('work order UI exposes approved steps controls and canonical materials', () => {
  assert.match(panel, /Plan aprobado/);
  assert.match(panel, /Secuencia de trabajo/);
  assert.match(panel, /Controles previos/);
  assert.match(panel, /Repuestos requeridos/);
  assert.match(detail, /WorkOrderStandardPlanPanel/);
});

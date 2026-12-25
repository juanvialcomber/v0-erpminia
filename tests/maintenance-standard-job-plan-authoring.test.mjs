import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync('supabase/migrations/20260827233000_standard_job_plan_authoring_v1.sql','utf8');
const preventive = fs.readFileSync('app/dashboard/mantenimiento/preventivo-horas/page.tsx','utf8');
const preventiveApi = fs.readFileSync('app/api/maintenance/preventive-hours/route.ts','utf8');
const apply = fs.readFileSync('lib/maintenance/apply-standard-job-plan.ts','utf8');
const applySql=fs.readFileSync('docs/production/sql/maintenance-standard-plan-apply-v1.review.sql','utf8');

const proposalFn = migration.split('create or replace function public.add_standard_job_plan_step_v1')[0];

test('standard plan proposal comes from an existing preventive schedule without invented steps', () => {
  assert.match(proposalFn,/propose_standard_job_plan_from_schedule_v1/);
  assert.match(proposalFn,/preventive_maintenance_schedules/);
  assert.match(proposalFn,/'proposed'/i);
  assert.doesNotMatch(proposalFn,/insert into public\.maintenance_standard_job_plan_steps/i);
});

test('standard plan cannot be approved empty', () => {
  assert.match(migration,/Agrega al menos un paso antes de aprobar/);
  assert.match(migration,/maintenance_standard_job_plan_steps/);
  assert.match(migration,/status='approved'/);
});

test('standard plan authoring RPCs remain backend only', () => {
  assert.match(migration,/revoke all on function public\.propose_standard_job_plan_from_schedule_v1.*public,anon,authenticated/i);
  assert.match(migration,/grant execute on function public\.propose_standard_job_plan_from_schedule_v1.*service_role/i);
});

test('preventive hours exposes standard plan workspace with live tenant-scoped readiness', () => {
  assert.match(preventive,/Planes estándar/);
  assert.match(preventive,/Procedimientos estándar disponibles/);
  assert.match(preventive,/standardPlans\.approved>0/);
  assert.match(preventiveApi,/maintenance_standard_job_plans/);
  assert.match(preventiveApi,/maintenance_standard_job_plan_applications/);
  assert.match(preventiveApi,/eq\('organization_id', context\.organizationId\)/);
  assert.doesNotMatch(preventive,/hoy no existen planes estándar aprobados ni BOM técnico cargado/i);
});

test('approved plan application preserves existing material requirements', () => {
  assert.match(apply,/motil_standard_plan_apply_preview_ready_v1/);
  assert.match(apply,/motil_apply_standard_plan_preview_v1/);
  assert.match(applySql,/motil_lock_execution_writer_v1\(p_org,p_ot\)/);
  assert.match(applySql,/NOT EXISTS\(SELECT 1 FROM public\.work_order_material_requirements r WHERE r\.organization_id=p_org AND r\.work_order_id=p_ot AND r\.canonical_product_id=pm\.canonical_product_id\)/);
  assert.doesNotMatch(applySql,/UPDATE public\.work_order_material_requirements/);
  assert.match(apply,/createdRequirements/);
});


test('MOTIL-generated plan proposals are explicit and still require human completion', () => {
  const api = fs.readFileSync('app/api/maintenance/standard-job-plans/route.ts','utf8');
  const page = fs.readFileSync('app/dashboard/mantenimiento/planes-estandar/page.tsx','utf8');

  assert.match(api,/proposal_source: plan\.proposed_by \? 'human' : 'motil'/);
  const helper=fs.readFileSync('lib/maintenance/standard-plan-authoring-preview.ts','utf8');
  const candidate=fs.readFileSync('docs/production/sql/maintenance-standard-plan-authoring-v1.review.sql','utf8');
  assert.match(api,/motil_change_standard_plan_status_preview_v1/);
  assert.match(helper,/Ariel debe completar el procedimiento antes de aprobar/);
  assert.match(candidate,/RAISE EXCEPTION 'STANDARD_PLAN_EMPTY'/);
  assert.match(page,/Propuesto por MOTIL/);
  assert.match(page,/Completar antes de aprobar/);
});


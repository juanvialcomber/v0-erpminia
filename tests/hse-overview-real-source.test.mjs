import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const path = (name)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const api=path('app/api/sostenibilidad/dashboard/overview/route.ts');
const ui=path('app/dashboard/sostenibilidad/page.tsx');
test('every tenant uses real source queries and no fixed example can contribute to HSE',()=>{
 assert.doesNotMatch(api,/DEMO_ORG|550e8400-e29b-41d4-a716-446655440000|NC-2025-001|compliance_score: 78/);
 assert.match(api,/\.eq\('organization_id', orgId\)/);
 assert.match(api,/\.in\('nc_id', orgNonconformanceIds\)/);
});
test('missing compliance is unknown, measured zero remains zero, and query errors are not a zero overview',()=>{
 assert.match(api,/compliance_score: complianceData\?\.compliance_score \?\? null/);
 assert.match(api,/trend: complianceData\?\.trend \?\? null/);
 assert.match(api,/No se pudo verificar el resumen HSE.' \}, \{ status: 503/);
 assert.match(ui,/typeof overview\?\.compliance_score === 'number'/);
 assert.match(ui,/Sin medición disponible/);
});
test('recorded completed and verified corrective actions share the same canonical status normalization',()=>{
 assert.ok(api.includes("['completed', 'verified'].includes(normalizeCorrectiveActionStatus(status))"));
});

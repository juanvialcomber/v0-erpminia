import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const route=readFileSync(new URL('../app/api/sostenibilidad/epp/route.ts',import.meta.url),'utf8');
const page=readFileSync(new URL('../app/dashboard/sostenibilidad/prevencion-riesgos/epp/page.tsx',import.meta.url),'utf8');
test('EPP catalog reads only the authorized organization and fails explicitly',()=>{
 const get=route.slice(route.indexOf('export async function GET'),route.indexOf('export async function POST'));
 assert.match(get,/getSustainabilityContext\(request\)/);
 assert.match(get,/\.eq\('organization_id', context\.organizationId\)/);
 assert.doesNotMatch(get,/\.is\('organization_id', null\)/);
 assert.match(get,/status: 503/);
 assert.doesNotMatch(get,/NextResponse\.json\(\{ data: \[\] \}\)/);
});
test('remote failure is distinct from a real empty catalog and not presented as zero',()=>{
 assert.match(page,/!response\.ok\) throw new Error/);
 assert.match(page,/!isLoading && !matrixError && Array\.isArray/);
 assert.match(page,/matrixAvailable \? activeEppCount : '—'/);
 assert.match(page,/No hay EPP registrados para tu empresa/);
 assert.match(page,/No hay EPP para estos filtros/);
});
test('catalog contains no baked-in recommendation rows and labels roles without asserting coverage',()=>{
 assert.doesNotMatch(page,/miningEppRecommendations|EPP minero recomendado|No hay EPP vencidos/);
 assert.match(page,/Cargos en la matriz/);
 assert.match(page,/<HSEEPPCard/);
});

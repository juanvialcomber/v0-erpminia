import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {materialCaseHref,materialCountHref,materialReviewFocus} from '../lib/bodega/material-review-workspace.mjs';

const review='a2645d37-57bf-4f99-bcc3-32b9771dd5c5',product='20000000-0000-4000-8000-000000000001';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('count-to-case link retains both identities and accepts no arbitrary return URL',()=>{
 assert.equal(materialCountHref(product,review),`/dashboard/bodega/conteo-motil?productId=${product}&reviewId=${review}`);
 assert.equal(materialCaseHref(review,product),`/dashboard/bodega/conciliar?reviewId=${review}&productId=${product}`);
 assert.deepEqual(materialReviewFocus(review.toUpperCase(),product),{reviewId:review,productId:product});
 assert.equal(materialCaseHref('/dashboard/finance',product),null);
 assert.equal(materialCaseHref(review,[product]),null);
 assert.equal(materialCountHref(product,'https://external.test/'),'/dashboard/bodega/conteo-motil?productId='+product);
});

test('focused GET verifies the open case in this organization before reading the Central warehouse count',()=>{
 const route=read('app/api/integrations/laudus/inventory-reconciliation-review/route.ts');
 const get=route.slice(route.indexOf('export async function GET'),route.indexOf('export async function POST'));
 assert.match(get,/requireModuleAccess\(request, MODULE_KEYS.BODEGA_INVENTARIO\)/);
 assert.match(get,/reviewIds.length!==1\|\|productIdsInLink.length!==1\|\|!focus/);
 assert.match(get,/\.eq\('status', 'open'\)/);
 assert.match(get,/reviewsQuery\.eq\('id',focus.reviewId\)\.eq\('entity_id',focus.productId\)/);
 assert.ok(get.indexOf("reviewsQuery.eq('id'")<get.indexOf('reviewsQuery.limit'));
 assert.match(get,/if\(focus&&rows.length===1\)/);
 assert.match(get,/\.eq\('organization_id',context.organizationId\)\.eq\('warehouse_id',warehouse.id\)\.eq\('canonical_product_id',focus.productId\)/);
 assert.doesNotMatch(get,/\.(insert|update|delete|upsert)\(/);
 const countPage=read('app/dashboard/bodega/conteo-motil/page.tsx');
 assert.match(countPage,/materialCaseHref\(params.get\('reviewId'\),product\)/);
 assert.match(countPage,/Registro guardado\. No se modificó el stock disponible\./);
});

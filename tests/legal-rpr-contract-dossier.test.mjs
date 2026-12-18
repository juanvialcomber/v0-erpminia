import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rprLaudusTrace } from '../lib/legal/rpr-contract-dossier.mjs';

const source = { data: { external_id: 49312, doc_number: 55, total_amount: 123 } };
test('RPR trace exposes only exact identifiers and count, never amount or closure', () => {
  assert.deepEqual(rprLaudusTrace(source, { count: 9 }), {
    state: 'linked', invoiceId: '49312', folio: '55', orderId: '29503', originCount: 9,
  });
  assert.deepEqual(rprLaudusTrace({ data: { external_id: 49000, doc_number: 55 } }, { count: 9 }), { state: 'unverified' });
  assert.deepEqual(rprLaudusTrace(source, { count: 0 }), { state: 'unverified' });
  assert.deepEqual(rprLaudusTrace(source, { count: null }), { state: 'unavailable' });
  assert.deepEqual(rprLaudusTrace({ ...source, error: true }, { count: 9 }), { state: 'unavailable' });
});

test('selected dossier is Legal-only and reads no financial fields or write methods', () => {
  const route = readFileSync('app/api/project-control/canonical-workbook-review/route.ts', 'utf8');
  const page = readFileSync('app/dashboard/legal/casos/rpr-f55/page.tsx', 'utf8');
  assert.match(route, /selected\.length && area!=='legal'/);
  assert.match(route, /\.select\('external_id,doc_number'\)/);
  assert.match(route, /\.eq\('resolution_status','exact_purchase_order'\)/);
  assert.doesNotMatch(route, /total_amount|paid_amount|outstanding_amount|\.insert\(|\.update\(|\.delete\(/);
  assert.match(page, /Esta ficha no presenta un acta de conformidad/);
  assert.match(page, /disponible/);
  assert.doesNotMatch(page, /method:\s*['"](POST|PATCH|PUT|DELETE)/);
});

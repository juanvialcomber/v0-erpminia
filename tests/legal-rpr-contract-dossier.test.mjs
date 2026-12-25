import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rprLaudusTrace, rprWorkbookExcerpt, rprConformityDraft, rprInternalRequests } from '../lib/legal/rpr-contract-dossier.mjs';

const source = { data: { external_id: 49312, doc_number: 55, supplier_external_id: 2006, total_amount: 123 } };
test('RPR trace exposes only exact identifiers and count, never amount or closure', () => {
  assert.deepEqual(rprLaudusTrace(source, { count: 9 }), {
    state: 'linked', invoiceId: '49312', folio: '55', orderId: '29503', originCount: 9,
  });
  assert.deepEqual(rprLaudusTrace({ data: { external_id: 49000, doc_number: 55 } }, { count: 9 }), { state: 'unverified' });
  assert.deepEqual(rprLaudusTrace(source, { count: 0 }), { state: 'unverified' });
  assert.deepEqual(rprLaudusTrace(source, { count: null }), { state: 'unavailable' });
  assert.deepEqual(rprLaudusTrace({ ...source, error: true }, { count: 9 }), { state: 'unavailable' });
});

test('selected dossier is Legal-only and only projects the numerical indication and never writes', () => {
  const route = readFileSync('app/api/project-control/canonical-workbook-review/route.ts', 'utf8');
  const page = readFileSync('app/dashboard/legal/casos/rpr-f55/page.tsx', 'utf8');
  assert.match(route, /selected\.length && \(area!=='legal'\|\|org!==rprDossierOrganization\)/);
  assert.match(route, /\.select\('external_id,doc_number,supplier_external_id'\)/);
  assert.match(route, /\.eq\('resolution_status','exact_purchase_order'\)/);
  assert.match(route, /retentionIndication:rprRetentionIndication\(trace,safeExcerpt,workbookAmount,balance\)/);
  assert.doesNotMatch(route, /total_amount|paid_amount|\.insert\(|\.update\(|\.delete\(/);
  assert.match(page, /Esta ficha no presenta un acta de conformidad/);
  assert.match(page, /disponible/);
  assert.doesNotMatch(page, /method:\s*['"](POST|PATCH|PUT|DELETE)/);
});

test('workbook excerpt presents only the exact cells and rounded percentages, not amounts or formulas', () => {
  const rows = [
    {source_row:71,scope_text:'Torre de ciclones OC-29503',other:'SECRET'},
    {source_row:80,advance_fraction:'0.19999999999999998'},
    {source_row:83,invoice_text:'F-55',retention_formula:'=+B83*5%'},
  ];
  assert.deepEqual(rprWorkbookExcerpt({data:rows}), {scope:'Torre de ciclones · OC 29503',invoice:'F-55',advancePercent:20,retentionPercent:5});
  assert.equal(rprWorkbookExcerpt({data:rows.slice(1)}),null);
  assert.equal(rprWorkbookExcerpt({data:[...rows.slice(0,2),{...rows[2],retention_formula:'=D20'}]}),null);
  assert.equal(rprWorkbookExcerpt({data:[...rows.slice(0,2),{...rows[2],invoice_text:'F-56'}]}),null);
  assert.equal(rprWorkbookExcerpt({data:[rows[0],rows[0],rows[2]]}),null);
});

test('copy-only draft is omitted unless invoice and order trace are both verified', () => {
  const trace = rprLaudusTrace({data:{external_id:49312,doc_number:55,supplier_external_id:2006}}, {count:9});
  const draft = rprConformityDraft(trace);
  assert.match(draft,/factura 55.*OC interna 29503/);
  assert.match(draft,/acta de conformidad/);
  assert.doesNotMatch(draft,/pagado|aprobado|@|CLP/);
  assert.equal(rprConformityDraft({state:'unavailable'}),null);
  assert.equal(rprConformityDraft({...trace,orderId:'123'}),null);
});

test('signature clause and service acta stay separate and neither draft is offered without the exact source', () => {
  const trace = rprLaudusTrace({data:{external_id:49312,doc_number:55,supplier_external_id:2006}}, {count:9});
  const [clause,acta] = rprInternalRequests(trace,true);
  assert.equal(clause.id,'clause');
  assert.match(clause.text,/contrato o anexo firmado/);
  assert.match(clause.evidence,/cláusula/);
  assert.doesNotMatch(clause.text,/acta|@|CLP/);
  assert.equal(acta.id,'conformity');
  assert.match(acta.text,/acta de conformidad/);
  assert.doesNotMatch(acta.text,/cláusula|@|CLP/);
  assert.deepEqual(rprInternalRequests({state:'unverified'},true),[]);
  assert.deepEqual(rprInternalRequests({...trace,invoiceId:'another'},true),[]);
  assert.deepEqual(rprInternalRequests(trace,false).map(item=>item.id),['conformity']);
  assert.deepEqual(rprLaudusTrace({data:{external_id:49312,doc_number:55,supplier_external_id:1}}, {count:9}),{state:'unverified'});
});

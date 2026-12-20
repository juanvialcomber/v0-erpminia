import test from 'node:test';
import assert from 'node:assert/strict';
import { firstReviewDocuments, summarizeEeccReview } from '../lib/eecc-review-queue.mjs';

const period = '2026-12-01';
const blank = { file_name: null, file_path: null };
const pdf = { file_name: 'test.pdf', file_path: 'test.pdf' };
const folder = (status, carpeta_documentos = [blank], compliance_period = period) => ({ status, carpeta_documentos, compliance_period });

test('eleven unfilled folders produce zero files to review and one current-month folder awaiting files', () => {
  const folders = [...Array.from({length: 10}, () => folder('pendiente', [blank], null)), folder('pendiente')];
  assert.deepEqual(summarizeEeccReview(folders, period), {
    total: 11, awaitingFiles: 1, firstReview: 0, secondReview: 0, approved: 0, rejected: 0,
  });
  assert.equal(folders.filter(row => firstReviewDocuments(row).length).length, 0);
});

test('first-review badge and queue skip missing files and decisions, retaining eligible early review and historical work', () => {
  const active = folder('en_revision_l1', [blank, pdf, {...pdf, file_path: null}, {...pdf, l1_status: 'cumple'}]);
  const early = folder('pendiente', [pdf], null);
  const l2 = folder('en_revision_l2', [pdf]);
  const completed = folder('aprobado', [pdf]);
  const folders = [active, early, l2, completed];
  assert.deepEqual(folders.map(firstReviewDocuments), [[pdf], [pdf], [], []]);
  assert.deepEqual(summarizeEeccReview(folders, period), {
    total: 4, awaitingFiles: 0, firstReview: 2, secondReview: 1, approved: 1, rejected: 0,
  });
});

test('saving or withdrawing the last reviewable file clears the first-review count', () => {
  assert.equal(summarizeEeccReview([folder('en_revision_l1', [pdf])], period).firstReview, 1);
  assert.equal(summarizeEeccReview([folder('en_revision_l1', [{...pdf, l1_status: 'no_cumple'}])], period).firstReview, 0);
  assert.equal(summarizeEeccReview([folder('pendiente', [blank])], period).firstReview, 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, sealReceipt, validateFactoryRun } from '../scripts/software-factory-contract.mjs';

const sha = char => char.repeat(40);
const hash = char => char.repeat(64);
const task = { contract: 'N3_SOFTWARE_FACTORY_V1', taskId: 'synthetic-01', repository: 'demo/repo',
  baseSha: sha('a'), goalDigest: hash('a'), editablePaths: ['lib/demo.mjs', 'tests/demo.test.mjs'],
  acceptanceIds: ['A1', 'A2'], publication: 'draft_only' };
const evidence = [
  { repositoryMapDigest: hash('b'), dependencyLockDigest: hash('c'), readPaths: ['package.json', 'lib/demo.mjs'] },
  { briefDigest: hash('d'), approvalReferenceDigest: hash('e'), acceptanceIds: ['A2', 'A1'] },
  { candidateSha: sha('b'), changedPaths: ['lib/demo.mjs', 'tests/demo.test.mjs'], diffDigest: hash('f') },
  { testedSha: sha('b'), diffDigest: hash('f'), ciConclusion: 'success', ciRunId: '123',
    testEvidenceDigest: hash('1'), passedAcceptanceIds: ['A1', 'A2'] }
];
function makeRun(overrides = {}, n = 4) {
  const receipts = [];
  ['research', 'specification', 'implementation', 'independent_review'].slice(0, n).forEach((stage, i) => {
    receipts.push(sealReceipt({ stage, role: ['preflight', 'preflight', 'builder', 'reviewer'][i],
      actor: ['analyst', 'analyst', 'coder', 'qa'][i], taskDigest: digest(task),
      predecessorDigest: receipts.at(-1)?.receiptDigest ?? null, state: 'PASS',
      evidence: evidence[i], ...overrides[i] }));
  });
  return { task, receipts, observedMainSha: sha('a'), observedCandidateSha: sha('b') };
}
test('each valid checkpoint selects only the next stage; no write is authorized', () => {
  for (const [i, stage] of ['research', 'specification', 'implementation', 'independent_review'].entries()) {
    const result = validateFactoryRun(makeRun({}, i));
    assert.equal(result.state, 'INCOMPLETE');
    assert.equal(result.resumeAt, stage);
    assert.equal(result.publicationAllowed, false);
  }
  const final = validateFactoryRun(makeRun());
  assert.equal(final.state, 'READY_FOR_OWNER_REVIEW');
  assert.equal(final.mergeAllowed, false);
  assert.equal(final.publicationAllowed, false);
});
test('stale base and mixed task checkpoints fail closed', () => {
  assert.equal(validateFactoryRun({ ...makeRun(), observedMainSha: sha('c') }).reason, 'BASE_CHANGED_REVALIDATE');
  assert.equal(validateFactoryRun(makeRun({ 1: { taskDigest: hash('0') } })).reason, 'INVALID_CHECKPOINT');
});
test('tampered, reordered or duplicated receipt cannot resume', () => {
  const run = makeRun();
  run.receipts[0] = { ...run.receipts[0], actor: 'other' };
  assert.equal(validateFactoryRun(run).reason, 'INVALID_CHECKPOINT');
  const reordered = makeRun();
  reordered.receipts.reverse();
  assert.equal(validateFactoryRun(reordered).reason, 'INVALID_CHECKPOINT');
});
test('specification must bind all declared acceptance criteria', () => {
  assert.equal(validateFactoryRun(makeRun({ 1: { evidence: { ...evidence[1], acceptanceIds: ['A1'] } } })).reason, 'SPEC_NOT_BOUND');
});
test('builder cannot change unrelated or traversal paths', () => {
  for (const path of ['.github/workflows/ci.yml', 'lib/../secret']) {
    assert.equal(validateFactoryRun(makeRun({ 2: { evidence: { ...evidence[2], changedPaths: [path] } } })).reason, 'IMPLEMENTATION_OUT_OF_SCOPE');
  }
});
test('review cannot reuse builder, tested SHA, wrong diff, failed CI or incomplete acceptance', () => {
  const bad = [
    { actor: 'coder' },
    { evidence: { ...evidence[3], testedSha: sha('c') } },
    { evidence: { ...evidence[3], diffDigest: hash('0') } },
    { evidence: { ...evidence[3], ciConclusion: 'failure' } },
    { evidence: { ...evidence[3], passedAcceptanceIds: ['A1'] } }
  ];
  for (const patch of bad) assert.equal(validateFactoryRun(makeRun({ 3: patch })).reason, 'REVIEW_NOT_EXACT_OR_INDEPENDENT');
  assert.equal(validateFactoryRun({ ...makeRun(), observedCandidateSha: sha('c') }).reason, 'REVIEW_NOT_EXACT_OR_INDEPENDENT');
});
test('unknown receipt or failure does not grant authority', () => {
  assert.equal(validateFactoryRun(makeRun({ 1: { state: 'FAIL' } })).state, 'HOLD');
  assert.equal(validateFactoryRun(makeRun({ 2: { actor: 123 } })).state, 'HOLD');
  assert.equal(validateFactoryRun(makeRun({ 3: { evidence: { ...evidence[3], ciRunId: 123 } } })).state, 'HOLD');
  assert.equal(validateFactoryRun({ ...makeRun(), receipts: null }).state, 'HOLD');
});

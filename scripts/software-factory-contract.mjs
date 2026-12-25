import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const isId = value => typeof value === 'string' && ID.test(value);
const stages = ['research', 'specification', 'implementation', 'independent_review'];
const roles = ['preflight', 'preflight', 'builder', 'reviewer'];
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safePath = value => typeof value === 'string' && value.length <= 300 &&
  !value.startsWith('/') && !value.includes('\\') &&
  value.split('/').every(part => part !== '' && part !== '.' && part !== '..');
const uniqueList = (values, check) => Array.isArray(values) && values.length > 0 &&
  values.length <= 300 && values.every(check) && new Set(values).size === values.length;

// Canonical hashes bind the task and checkpoints; they are not digital signatures.
function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (plain(value)) return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export const digest = value => createHash('sha256').update(stable(value)).digest('hex');
export const sealReceipt = receipt => ({ ...receipt, receiptDigest: digest(receipt) });

export function validateFactoryRun(run) {
  const hold = (reason, resumeAt = null) => ({
    state: 'HOLD', reason, resumeAt, publicationAllowed: false, mergeAllowed: false
  });
  if (!plain(run) || !plain(run.task) || !Array.isArray(run.receipts)) return hold('INVALID_ENVELOPE');
  const task = run.task;
  if (task.contract !== 'N3_SOFTWARE_FACTORY_V1' || !isId(task.taskId) ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(task.repository || '') ||
      !SHA.test(task.baseSha || '') || !DIGEST.test(task.goalDigest || '') ||
      !uniqueList(task.editablePaths, safePath) ||
      !uniqueList(task.acceptanceIds, v => typeof v === 'string' && ID.test(v)) ||
      task.publication !== 'draft_only') return hold('INVALID_TASK');
  if (!SHA.test(run.observedMainSha || '') || run.observedMainSha !== task.baseSha) {
    return hold('BASE_CHANGED_REVALIDATE');
  }
  if (run.receipts.length > stages.length) return hold('UNEXPECTED_STAGE');
  const taskDigest = digest(task);
  let predecessor = null, build = null;
  const actors = new Set();
  for (let i = 0; i < run.receipts.length; i++) {
    const r = run.receipts[i], stage = stages[i];
    if (!plain(r)) return hold('INVALID_RECEIPT', stage);
    const { receiptDigest, ...body } = r;
    if (r.stage !== stage || r.role !== roles[i] || r.taskDigest !== taskDigest ||
        r.predecessorDigest !== predecessor || !isId(r.actor) ||
        !DIGEST.test(receiptDigest || '') || digest(body) !== receiptDigest ||
        r.state !== 'PASS' || !plain(r.evidence)) return hold('INVALID_CHECKPOINT', stage);
    const e = r.evidence;
    if (stage === 'research' && (!DIGEST.test(e.repositoryMapDigest || '') ||
        !DIGEST.test(e.dependencyLockDigest || '') ||
        !uniqueList(e.readPaths, safePath))) return hold('RESEARCH_INCOMPLETE', stage);
    if (stage === 'specification' && (!DIGEST.test(e.briefDigest || '') ||
        !DIGEST.test(e.approvalReferenceDigest || '') ||
        !uniqueList(e.acceptanceIds, v => typeof v === 'string' && ID.test(v)) ||
        digest([...e.acceptanceIds].sort()) !== digest([...task.acceptanceIds].sort()))) {
      return hold('SPEC_NOT_BOUND', stage);
    }
    if (stage === 'implementation') {
      if (!SHA.test(e.candidateSha || '') || e.candidateSha === task.baseSha ||
          !uniqueList(e.changedPaths, safePath) || e.changedPaths.some(path => !task.editablePaths.includes(path)) ||
          !DIGEST.test(e.diffDigest || '') || actors.has(r.actor)) return hold('IMPLEMENTATION_OUT_OF_SCOPE', stage);
      build = r;
    }
    if (stage === 'independent_review') {
      if (actors.has(r.actor) || !build ||
          e.testedSha !== build.evidence.candidateSha || e.testedSha !== run.observedCandidateSha ||
          e.diffDigest !== build.evidence.diffDigest || e.ciConclusion !== 'success' ||
          !isId(e.ciRunId) || !DIGEST.test(e.testEvidenceDigest || '') ||
          !uniqueList(e.passedAcceptanceIds, v => typeof v === 'string' && ID.test(v)) ||
          digest([...e.passedAcceptanceIds].sort()) !== digest([...task.acceptanceIds].sort())) {
        return hold('REVIEW_NOT_EXACT_OR_INDEPENDENT', stage);
      }
    }
    actors.add(r.actor);
    predecessor = receiptDigest;
  }
  if (run.receipts.length < stages.length) {
    return { state: 'INCOMPLETE', resumeAt: stages[run.receipts.length], checkpoint: predecessor,
      publicationAllowed: false, mergeAllowed: false };
  }
  // Structural validation only. Caller must independently verify credentials,
  // source files, CI API data, mandate and owner decision before any action.
  return { state: 'READY_FOR_OWNER_REVIEW', resumeAt: null, checkpoint: predecessor,
    publicationAllowed: false, mergeAllowed: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = readFileSync(process.argv[2], 'utf8');
    if (Buffer.byteLength(input) > 1_000_000) throw new Error('input size');
    const result = validateFactoryRun(JSON.parse(input));
    console.log(JSON.stringify(result));
    process.exitCode = result.state === 'READY_FOR_OWNER_REVIEW' ? 0 : 1;
  } catch {
    console.log(JSON.stringify({ state: 'HOLD', reason: 'UNREADABLE_ENVELOPE',
      publicationAllowed: false, mergeAllowed: false }));
    process.exitCode = 1;
  }
}

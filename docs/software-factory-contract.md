# N3uralia software factory: evidence contract v1

This pilot contract separates research, a bounded specification, implementation
and independent review for MOTIL. It does not change runtime, scheduling,
authorization, budgets, provider or production deployment. The existing read-only
QA mandate remains separate. Do not reactivate a prior development grant.

| Stage | Responsible role | Evidence handed forward |
| --- | --- | --- |
| Research | Preflightin | repository map, exact base, lockfile, files read |
| Specification | Preflightin | approved goal, acceptance IDs, brief and approval reference |
| Implementation | Travis Brutal | isolated candidate SHA, exact changed paths and diff digest |
| Independent review | Qalito | separately observed candidate SHA, CI result and acceptance evidence |

Use a fresh context per role with only the approved task, task digest and prior
receipt. Hashes are SHA-256; Git commit identifiers are full 40-character SHA.
Store the trusted artifacts and receipts in the existing authorized private
task store, not in this public repository. Never include credentials, customer
data, raw messages or hidden prompts in the envelope.

The executable validator is intentionally network-free. Provide a JSON
envelope with `task` (contract, taskId, repository, baseSha, goalDigest,
editablePaths, acceptanceIds, publication: draft_only), `observedMainSha`,
`observedCandidateSha`, and ordered `receipts`. Each receipt names its
stage, role, actor, taskDigest, predecessorDigest (null for first), state PASS,
evidence and receiptDigest. See synthetic tests for exact shape.

`node scripts/software-factory-contract.mjs private-receipt.json`

An incomplete envelope returns the next stage without repeating completed work.
Invalid/reordered receipts, changed base, out-of-scope paths, stale candidate,
failed checks and self-review HOLD. Resolve failures in the same scoped task;
if main moved revalidate and obtain a new bound specification instead of
replaying stale evidence. Use an existing CI run rather than adding new runners.

**Trust boundary:** a digest is not a signature; this validates structure and
consistency, not authenticity. Observe GitHub base/head, diff, CI, reviewer/actor
identities and approvals from trusted channels. A trusted orchestrator must
persist and verify receipts and enforce mandate, task scope, idempotency and
reviewer separation. The validator always returns publicationAllowed=false and
mergeAllowed=false. READY_FOR_OWNER_REVIEW is a review package, not an approval.
The existing human merge/release controls remain in force.

Next integration: connect this verifier to Monitor's approved workflow in a
separate PR; prove checkpoint recovery and a useful end-to-end draft on a
synthetic task before allowing product work. Keep production QA read-only.

# Workshop report correction lineage

Fleet 360 → Trazabilidad de versiones de taller compares conflicting staging
rows. It is evidence-only and uses the existing organization-wide review gate.
Each side retains its SHA-256, manifest, source sheet/row, internal report day,
email timestamp, reported status/meter/target, and its own linkage status.
A matching printed equipment name is not proof of canonical identity. A
different internal date, site, sheet or row never establishes a correction.
The existing same-day readings/conflict and maintenance-review behavior remains
unchanged. No official reading, identity, availability, order, or metric is
changed by this feature.

## Evidence contract

Same meter/target and differing state are only a *possible* correction. To
document an explicit sender correction, a separately authorized evidence
reviewer must verify the original messages, authenticated sender, attachment
bytes and SHA, same Gmail thread and exact preceding/current report row.
The later attachment's trusted manifest profile must identify the corresponding
verified Gmail message and archived message evidence SHA, and carry exactly one
matching entry in `workshop_correction_evidence_v1`. It requires these fields:

- review_status = reviewed; declaration = explicit_correction
- predecessor_manifest_id, predecessor_file_sha256, corrected_file_sha256
- predecessor_gmail_message_id, corrected_gmail_message_id, gmail_thread_id
- correction_message_evidence_sha256 matching that manifest's
  message_evidence_sha256
- mine_name, asset_name_raw, report_date, source_sheet, source_row

Both attachment manifests must have `sender_verified` and
`original_gmail_attachment_hash_verified` true, and the same verified
`gmail_thread_id`. More than two versions, conflicting canonical candidates,
a missing original, a different reading/target/plan, a failed query, ambiguous
source evidence, reversed timestamps or duplicate receipts cannot establish a
documented correction. Even documented correction is only a sender's
statement, not permission to promote anything.

Historical manifests may lack these fields. Their status remains possible
correction or disagreement, never automatically certified. This feature does
not write receipts, modify manifests, or backfill any missing evidence.
The ingestion/reviewer step must be implemented and authorized separately.
Do not put customer message IDs, credentials, or real raw source rows in Git.

## Actionable outstanding evidence

The comparison provides a structured checklist of missing evidence for each
possible correction: authenticated sender, exact attachment hashes, same
thread and chronological pair, archived correction message digest, unique
reviewed row-bound receipt, original manifest and complete source query.
If more than two candidate versions compete, the exact pair needs resolution.
This is a diagnostic projection, not a receipt producer. Neither the page nor
the API may set source verification flags or transfer candidate identity.
Reviewers prepare and validate private evidence separately; only a separately
authorized persistence step can record it.

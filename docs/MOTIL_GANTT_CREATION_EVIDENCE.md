# Evidence recorded when Gantt commitments are created

New commitments created from **Excepciones operacionales** can carry an immutable
receipt: the exception indicator, Chile business day, consultation time, exact
source count, and up to 50 source UUIDs ordered by UUID. Only IDs are copied,
never titles, documents, or personal details. The authorized assignment route
consults the same tenant-scoped source as the live indicator and checks that its
count still matches the form before inserting. The receipt and commitment are
one write. The receipt describes that live consultation, not the previous view
or a transaction lock over the source records. Over 50 matches, the list is
explicitly partial and does not imply prioritization.

**Evidencia al crear** stays unchanged if source records change. **Consultar
fuente actual** is a separate live query. Counts are comparable only within the
same Chile business day; an equal count does not prove the matching IDs are
unchanged. Legacy records have no creation receipt and are not backfilled.

## Rollout and check

Ship the app and review/apply the additive migration separately. Before the
column exists, authorized users can still create assignments under the previous
behavior, explicitly without a receipt; no other storage error silently falls
back. Do not enable by applying the migration to production without approval.

Verify with nonproduction test data: create an assignment, check that the
receipt and source indicator match, change the source data, and confirm the
receipt stays unchanged. Reassign or change the deadline and confirm the receipt
is preserved. Confirm a pre-migration commitment displays no receipt, a changed
source count requests refresh before saving, >50 matches display partial
coverage, and the general Actions view does not return receipt data. Verify both
administrator and non-administrator access. Run
`node --test tests/gantt-creation-evidence.test.mjs` for the pure validation and
migration against an isolated Postgres fixture.

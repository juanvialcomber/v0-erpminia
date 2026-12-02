# Availability identity reconciliation — inactive candidate

The daily evidence tables and canonical master remain the only sources. This candidate adds an append-only decision receipt and an invoker RPC restricted to the server service role. The API checks both existing maintenance write guards; organization and actor are derived from the authenticated server context.

- Lock order: organization advisory transaction lock, source, observation, canonical asset. The Don Jaime importer acquires the same organization lock. Exact bytes containing reviewed identities become an explicit no-op on replay; a different report may supersede the source without transferring a decision.
- Request UUID + exact source ID + row hash + full timestamp. Replays with identical actor/payload return the original receipt; stale rows, newer/conflicting source, inactive or foreign assets, repeated canonical assets and second decisions are denied.
- Identity confirmation changes identity coverage, not the raw report, location or approved operating state. The classification stays review_required and the shared summary emits a status_review exception. The publication gate is not relaxed.
- The existing picker stays read-only. The review response provides exact row targets for later approved UI wiring.
- SQL is intentionally under supabase/review, not migrations. Do not apply it as-is to production. The previous connector denial of live SQL remains unresolved. Before generating a versioned migration with Supabase CLI: inspect actual schema and grants, identify all writers, verify role matrix, exercise two independent concurrent sessions for reviewer/reviewer and importer/reviewer, run database advisors, review rollback and archival behavior. Only then apply with explicit authorization.
- Server flag MOTIL_AVAILABILITY_RECONCILIATION_ENABLED defaults off; never set it until those checks and authenticated QA pass. No new production database or permanent branch is necessary.

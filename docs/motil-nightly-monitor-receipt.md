# MOTIL nightly receipt — Monitor contract v1

The existing nightly quality workflow produces a Spanish summary and a small JSON artifact, **motil-nightly-report**, in the same job. It does not dispatch repairs, publish code, receive production credentials, add runners or alter scheduling. The artifact expires after seven days; the Actions run log is authoritative.

Monitor may read the artifact via the authorized GitHub Actions API (read-only Actions permission); match the repository, workflow, run ID, attempt and SHA against GitHub's actual completed run. The JSON uses schemaVersion 1 and reports all ten planned checks independently. An absent, expired, malformed or mismatched artifact is **no evidence**, not a pass. A skipped/cancelled workflow remains incomplete even if another run is green. A passing receipt is only green when the same GitHub run concluded success. Do not infer the next schedule start from generatedAt: GitHub may start scheduled jobs late.

Outcome values: passed, failed, incomplete. firstFailure is null or a fixed check identifier, display label and reproduction command. The receipt does not contain logs, secrets, client records or arbitrary environment values. Monitor must not surface client-sensitive repository information externally.

A failed check can become a deduplicated proposed task keyed by repository, workflow and failing check; any repair must be separately scoped and authorized. No automatic production merge or Copilot dispatch. Moderate/low dependency findings do not fail the existing high threshold; inspect the audit log rather than claiming a vulnerability-free state.

First integration step: ingest read-only receipts and link to the source run. A Monitor repository change is separate from this producer.

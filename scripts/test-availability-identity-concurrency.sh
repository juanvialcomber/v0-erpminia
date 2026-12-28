#!/usr/bin/env bash
set -euo pipefail
# Disposable runner cluster only. Never connect to Supabase or a shared database.
bin="$(pg_config --bindir)"
if [[ ! -x "$bin/initdb" ]]; then
  executable="$(find /usr/lib/postgresql -path '*/bin/initdb' -type f | sort -V | tail -n1)"
  [[ -n "$executable" ]] || { echo "PostgreSQL server binaries unavailable"; exit 1; }
  bin="$(dirname "$executable")"
fi
root="$(mktemp -d /tmp/motil-availability-ci.XXXXXXXX)"
cleanup() {
  "$bin/pg_ctl" -D "$root/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf -- "$root"
}
trap cleanup EXIT
mkdir -m 700 "$root/socket"
"$bin/initdb" -D "$root/data" --auth-local=trust --auth-host=reject --no-locale >/dev/null
"$bin/pg_ctl" -D "$root/data" -l "$root/postgres.log" -o "-F -k $root/socket -h '' -p 54329" -w start
unset DATABASE_URL PGPASSWORD PGSERVICE PGSERVICEFILE
export PGHOST="$root/socket" PGPORT=54329 PGUSER="$(id -un)" PGDATABASE=postgres
export MOTIL_AVAILABILITY_TEST_MODE=ephemeral-local
node --test scripts/test-availability-identity-concurrency.mjs
node --test scripts/test-procurement-supply-concurrency.mjs
node --test scripts/test-recovery-commitment-ledger.mjs

node --test scripts/test-project-budget-workspace.mjs

node --test scripts/test-project-monthly-close.mjs

node --test scripts/test-project-laudus-reconciliation.mjs

# MB-08: disposable fixture only, same isolated runner cluster.
node --test scripts/test-maintenance-close-atomicity.mjs

# MB-09: actual catalog function bodies, schema-shaped fixtures and two-session proof.
node --test scripts/test-maintenance-close-real-schema.mjs

# MB-10: isolated writer rollback and real API receipt concurrency.
node --test scripts/test-maintenance-close-preview.mjs

# MB-11: remaining closure writers and timer races, isolated databases only.
node --test scripts/test-maintenance-close-writers-mb11.mjs
node --test scripts/test-maintenance-timer-writers.mjs

# MB-12: complete material, admission, procurement, cost and direct-client gates.
# Every runner re-verifies this disposable socket before creating its own DB.
node --test scripts/test-maintenance-material-writers-mb12.mjs
node --test scripts/test-maintenance-field-admission-mb12.mjs
node --test scripts/test-maintenance-purchase-receipt-writers.mjs
MOTIL_MB12_TEST_CONCURRENCY=1 node --test scripts/test-maintenance-external-cost-cutover.mjs
node --test scripts/test-maintenance-direct-client-fence.mjs

# MB-13: isolated remaining service writers; no shared QA or production writes.
node --test scripts/test-maintenance-lifecycle-writers.mjs
node --test scripts/test-maintenance-standard-plan-apply.mjs
node --test scripts/test-maintenance-planning-preview.mjs
MOTIL_MB13_TEST_CONCURRENCY=1 node --test scripts/test-maintenance-offline-note-preview.mjs


# MB-14: isolated assignment, identity, preventive and plan lifecycle receipts.
node --test scripts/test-maintenance-assignment-writers.mjs
node --test scripts/test-maintenance-asset-identity-preview.mjs
node --test scripts/test-maintenance-preventive-generation-mb14.mjs
node --test scripts/test-maintenance-standard-plan-authoring.mjs

# MB-15: one review installation, role fences and cross-writer races in a disposable DB.
node --test scripts/test-maintenance-integrated-mb15.mjs

# Technical-close reconciliation: exact retry and rollback in two socket-only sessions.
node --test scripts/test-maintenance-technical-close-concurrency.mjs

#!/usr/bin/env bash
# The ordinary release gate and a focused security coverage gate. No paid calls,
# installs, production writes, or success claims for failed audits.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "1. Full production build, migration validation, lint, Node tests and focused security coverage"
pnpm build
echo "2. Repository secret scan"
pnpm security:secrets

echo "3. Production dependency audit"
prod_status=0
pnpm audit --prod || prod_status=$?
echo "4. Complete dependency audit (includes development tools)"
full_status=0
pnpm audit || full_status=$?
printf 'Dependency audit exit codes: production=%s complete=%s\n' "$prod_status" "$full_status"
if (( prod_status != 0 || full_status != 0 )); then
  echo "QA and build completed; dependency audit has outstanding findings or failed to complete." >&2
  exit 1
fi
echo "QA and security audit completed."

# Migrate the inactive Jest harness to the release-gated Node suite

The production release gate already invokes `pnpm build`, including the existing
`node --test tests/*.test.mjs` postbuild suite. The old separate Jest configuration
could not start (`Preset ts-jest not found`), and its twelve security examples had
only `expect(true).toBe(true)`. The only real legacy behavior test was a signed
auth-cookie round trip. No product behavior, permission, database, or CI workflow
is changed by this migration.

The new tests run as part of the regular suite. They preserve the original cookie
identity, role and session assertions and add rejection of tampered, expired,
malformed, incorrectly signed and unconfigured tokens. The replacement twelve
security cases execute actual repository handlers/components with synthetic,
network-disabled dependencies; the RLS checks use disposable PostgreSQL (PGlite)
with the reviewed role-grants migration and live-catalog self-read policy modeled
explicitly. No real data or credentials are used.

The legacy placeholder descriptions were not evidence of effective security.
The existing contract denies non-administrators access to the protected
administration UI/data; it is not a universal redirect for every `/admin` URL.
Existing anti-framing policy is SAMEORIGIN plus CSP frame-ancestors self, not
the old placeholder's claimed DENY. The role-permissions catalogs are server-only;
administrative reads are tenant-bound APIs, not direct browser grants.
These distinctions are explicitly tested rather than changing live policy.

The old global Jest 80% coverage threshold was declared in an unexecutable
configuration. It was not a verified baseline. A working 80% minimum for line,
branch and function coverage of the actual auth-cookie module is now executable
with `pnpm test:security-coverage` and is required by `postbuild`. The full existing test and browser release
gates remain unchanged, and no global 80% coverage is claimed. A broad coverage
baseline is a separate task rather than assigning invented coverage to static
source checks. `scripts/qa-audit.sh` runs the build, real coverage and secret
scan, then both production and full dependency audits; it reports nonzero audit
results and never labels outstanding findings or audit errors as a clean run.

The existing canonical budget DOM test retains the same jsdom 26.1.0 engine through an explicit development dependency instead of resolving it through the Jest wrapper. The release and nightly lifecycle tests enforce the original single build/full suite plus the new coverage thresholds; no test assertions are dropped. The old runner is removed, not moved to devDependencies to hide warnings.
The production dependency audit now has zero alerts in the isolated candidate.
Full dependency audit is separate: remaining findings in development tools
(Cypress/ESLint) are not hidden or claimed fixed. No unsupported major overrides.

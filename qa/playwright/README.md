# MOTIL browser QA

Playwright runs independently from the Next.js / pnpm dependency tree.

Local setup:

```bash
npm ci --prefix qa/playwright
./qa/playwright/node_modules/.bin/playwright install chromium
MOTIL_QA_URL=https://www.motil.app node qa/playwright/smoke.cjs
```

Read-only public smoke: desktop/mobile login layout, keyboard focus, labels, no horizontal overflow, fleet API denial and protected-page return path. Nightly quality runs this in the same runner after build and dependency audit. Optional HSE access-denial check. No credentials, customer data, or production writes. Manual `target_url` supports unauthenticated preview checks. No screenshots or private artifacts are uploaded.

## Authorized read-only QA

A separate GitHub Actions job supports Fleet 360 visual and data reconciliation on `main` only. Configure environment `motil-qa` with protected secrets `MOTIL_QA_EMAIL` and `MOTIL_QA_PASSWORD` in GitHub Settings. Enable required reviewers on that environment, then manually run **Playwright browser QA** and check `run_authenticated`. The authenticated job uses the fixed canonical origin `https://www.motil.app`, signs in once and verifies `/api/me/access`. It compares the actual Fleet 360 browser response with its summary and visible cards, checks duplicates, known versus unknown, maintenance evidence, priority order, search and overflow on desktop/mobile. It blocks non-GET/HEAD browser requests after login. No customer values, screenshots, traces, session state, or credentials are uploaded or logged. It fails safely on missing secrets, unavailable data, or unavailable module access. When the role permits Compras, the same existing session additionally checks the actual operational summary against its API, excludes UAT receipts, and validates the read/edit link on desktop/mobile. A role without that module must receive API 403; positive display is explicitly not exercised. The protected environment remains manual; the nightly Worker does not inherit these credentials or permissions.

Do not store real passwords in Git history, workflow inputs, screenshots or logs. Rotate any password previously pasted into a chat. The synthetic fleet contract regression is included in the complete build suite. Completing or approving real OTs requires separate controlled QA.

## Modernizing historical Cypress scenarios (2026-12-26)

The earlier `cypress/e2e/critical-workflows.cy.ts` remains unchanged as
historical intent, **not** proof of execution. Its public signup path, selectors,
credentials, missing support file and assumptions that time alone changes live
measurements do not describe the current application. No old test is silently
deleted or marked passed.

The existing release and nightly gates now run two complementary checks in the
same runner:

- `critical-auth.cjs`: starts the **built candidate** on fixed loopback using
  placeholder configuration, refusing local dotenv files. Desktop/mobile exercise native required fields,
  synthetic rejected login, disabled duplicate-submit control, retry, and a
  synthetic accepted login whose real session endpoint still denies access.
  The synthetic responses are intercepted locally and never sent to any
  authentication service. All other non-GET/HEAD or off-origin browser
  requests are blocked. The script verifies registration and private routes
  against the actual built candidate.
- `smoke.cjs`: existing public layout/Fleet checks plus anonymous GET-only
  route and API denial for Production, Warehouse (with negative-stock filter),
  Purchases, Admin permissions, Intelligence and KPI. Registration must route
  to the real admin-only login and access must deny an anonymous session.
  No user IDs, cookies, rows, or customer data are logged.

Local execution after the normal build:
```bash
node qa/playwright/critical-auth.cjs
MOTIL_QA_URL=https://www.motil.app node qa/playwright/smoke.cjs
```

### Coverage migration register

| Historical Cypress intent | Present verified contract / remaining gap |
|---|---|
| Signup and password rules | Public registration is admin-only; required input and rejected credential/session/retry tested on the built candidate. Administrator-created account provisioning requires a disposable tenant. |
| Login, dashboard module navigation, RBAC | Real anonymous route/API denial; actual session failure tested; protected authenticated Fleet 360 and existing role-navigation specs remain separate, require approved QA identity. No role granted by fixtures. |
| Production equipment, telemetry refresh, critical alarms | Protected Production route/API; actual evidence tests in the full Node suite; fixture-based telemetry timing and authenticated visual alerts are pending. No expectation that live readings must arbitrarily change. |
| Warehouse FIFO and critical stock | Protected inventory routes/API including preserved negative-stock filter; existing stock/evidence/regression tests retained; authenticated FIFO and alert UI still require controlled fixtures. |
| Create purchase order and status progression | Protected purchase page/API; protected read-only Compras reconciles actual API counts with visible summary and role-specific action link. Existing procurement authorization and evidence tests retained. End-to-end creation/transition only in isolated tenant, never against production. |
| Viewer/admin control permissions | Anonymous admin API/page denial; existing runtime permission tests retained; real viewer/admin checks require separately approved roles. |
| Operational AI insights and KPIs | Actual protected pages/APIs; existing intelligence tests retained; authenticated display/refresh against controlled evidence pending. Never assume all eight historic selectors still exist. |

This block intentionally does not certify authenticated business writes or
telemetry changes. It adds a fail-closed candidate browser check and a
real production read-only boundary check, not a mocked production integration.

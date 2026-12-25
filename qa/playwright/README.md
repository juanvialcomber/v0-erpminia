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

A separate GitHub Actions job supports Fleet 360 visual and data reconciliation on `main` only. Configure environment `motil-qa` with protected secrets `MOTIL_QA_EMAIL` and `MOTIL_QA_PASSWORD` in GitHub Settings. Enable required reviewers on that environment, then manually run **Playwright browser QA** and check `run_authenticated`. The authenticated job uses the fixed canonical origin `https://www.motil.app`, signs in once and verifies `/api/me/access`. It compares the actual Fleet 360 browser response with its summary and visible cards, checks duplicates, known versus unknown, maintenance evidence, priority order, search and overflow on desktop/mobile. It blocks non-GET/HEAD browser requests after login. No customer values, screenshots, traces, session state, or credentials are uploaded or logged. It fails safely on missing secrets, unavailable data, or unavailable module access. The protected environment remains manual; the nightly Worker does not inherit these credentials or permissions.

Do not store real passwords in Git history, workflow inputs, screenshots or logs. Rotate any password previously pasted into a chat. The synthetic fleet contract regression is included in the complete build suite. Completing or approving real OTs requires separate controlled QA.

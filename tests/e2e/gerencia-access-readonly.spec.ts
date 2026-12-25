import { expect, test } from "@playwright/test"

// Existing read-only QA accounts are deliberately outside the manager grant.
// Never retain screenshots, traces, videos, storage state or response contents.
test.use({ screenshot: "off", trace: "off", video: "off" })

const coveragePath = "/api/gerencia/project-evidence-coverage"

test("Gerencia coverage never returns operational data without a session", async ({ request }) => {
  const response = await request.get(coveragePath, { maxRedirects: 0 })
  expect(response.status()).toBe(401)
  const body: unknown = await response.json().catch(() => null)
  const safe = !!body && typeof body === "object" &&
    Object.keys(body).length === 1 && "error" in body && typeof body.error === "string"
  expect(safe, "Anonymous response must contain only an error, not coverage").toBe(true)
})

test.describe("existing QA role without an executive grant", () => {
  test.skip(!process.env.MOTIL_QA_EMAIL || !process.env.MOTIL_QA_PASSWORD, "Existing manual read-only QA credentials required")

  test("authenticated QA role without Gerencia access sees a denial, never zero coverage", async ({ page }) => {
    const email = process.env.MOTIL_QA_EMAIL
    const password = process.env.MOTIL_QA_PASSWORD
    if (!email || !password) throw new Error("QA credentials not available")

    await page.goto("/auth/login", { waitUntil: "domcontentloaded" })
    await page.locator("#email").fill(email)
    await page.locator("#password").fill(password)
    await page.locator('button[type="submit"]').click()
    await expect(page).toHaveURL(/\/dashboard(?:[/?#]|$)/, { timeout: 30000 })

    const identity = await page.request.get("/api/me/access", { maxRedirects: 0 })
    expect(identity.status()).toBe(200)
    const hasSession = await identity.json().then(payload => Boolean(payload?.user?.id && payload?.organizationId)).catch(() => false)
    expect(hasSession, "A real QA session is required before checking access").toBe(true)

    const response = await page.request.get(coveragePath, { maxRedirects: 0 })
    expect(response.status()).toBe(403)
    expect(response.headers()["cache-control"]?.includes("no-store"), "Authorization denial must not be cached").toBe(true)
    const body: unknown = await response.json().catch(() => null)
    const safe = !!body && typeof body === "object" &&
      Object.keys(body).length === 1 && "status" in body && body.status === "not_enabled"
    expect(safe, "Restricted response must not contain counts, totals, or project rows").toBe(true)
  })
})

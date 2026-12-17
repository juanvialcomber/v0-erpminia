import { expect, test } from "@playwright/test"
import { executiveRiskTargets } from "../../lib/gerencia/gantt-executive-risk.mjs"

const base = process.env.PLAYWRIGHT_BASE_URL
const state = process.env.MOTIL_QA_STORAGE_STATE
const readMethods = new Set(["GET", "HEAD", "OPTIONS"])
const ganttRoute = "/dashboard/gerencia/avance-gantt"

test.use({
  storageState: state || { cookies: [], origins: [] },
  serviceWorkers: "block",
  screenshot: "off",
  trace: "off",
  video: "off",
})

test.describe("Gantt block 03 · authenticated read-only", () => {
  test.skip(!base || !state, "Set an explicit QA URL and an isolated signed-in admin state")

  test("executive links, dependency details and historical follow-up are reachable without business writes", async ({ page }) => {
    test.setTimeout(60000)
    const origin = new URL(base!).origin
    let attemptedWrites = 0
    // An isolated session is already authenticated; block any same-origin API mutation.
    await page.route(
      url => url.origin === origin && url.pathname.startsWith("/api/"),
      async route => {
        if (readMethods.has(route.request().method())) {
          await route.continue()
          return
        }
        attemptedWrites++
        await route.abort("blockedbyclient")
      },
    )

    const performance = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.origin === origin && url.pathname === "/api/gerencia/gantt-performance" &&
        response.request().method() === "GET"
    }, { timeout: 35000 })
    await page.goto(ganttRoute, { waitUntil: "domcontentloaded" })
    await expect(page).toHaveURL(/\/dashboard\/gerencia\/avance-gantt(?:[?#]|$)/)
    await expect(page.getByRole("region", { name: "Carta Gantt", exact: true })).toBeVisible()
    expect((await performance).status(), "Admin Gantt snapshot must load").toBe(200)

    const executive = page.getByRole("region", { name: "Resumen ejecutivo de riesgos Gantt" })
    const nav = executive.getByRole("navigation", { name: "Ir al detalle de riesgos" })
    await expect(executive).toBeVisible()
    await expect(nav.getByRole("link")).toHaveCount(5)
    for (const target of Object.values(executiveRiskTargets)) {
      const link = nav.locator(`a[href="#${target}"]`)
      await expect(link).toHaveCount(1)
      await expect(page.locator(`#${target}`)).toHaveCount(1)
      await link.click()
      await expect.poll(() => new URL(page.url()).hash).toBe("#" + target)
    }

    const recurrence = page.getByRole("region", { name: "Excepciones recurrentes del Gantt" })
    const followup = recurrence.getByRole("region", { name: "Seguimiento recomendado del Gantt" })
    await expect(followup).toBeVisible()
    const longWindow = recurrence.getByRole("button", { name: "Últimos 56 días" })
    await longWindow.click()
    await expect(longWindow).toHaveAttribute("aria-pressed", "true")
    await expect(followup).toContainText("últimos 28 días")
    const shortWindow = recurrence.getByRole("button", { name: "Últimos 28 días" })
    await shortWindow.click()
    await expect(shortWindow).toHaveAttribute("aria-pressed", "true")

    // Real instances may have no evidence qualifying for follow-up.
    const disclosure = followup.getByText("Ver evidencia de la recomendación", { exact: true })
    if (await disclosure.count() > 0) {
      await disclosure.first().click()
      await expect(followup.getByRole("list", { name: "Jornadas registradas · últimos 28 días" }).first()).toBeVisible()
    } else {
      await expect(followup.getByText("No hay evidencia suficiente para sugerir un seguimiento en esta selección.")).toBeVisible()
    }

    const gantt = page.getByRole("region", { name: "Carta Gantt", exact: true })
    await gantt.getByRole("button", { name: "Dependencias", exact: true }).click()
    const dependencies = page.getByRole("region", { name: "Impacto de dependencias propuestas" })
    await expect(dependencies).toBeVisible()
    await dependencies.getByRole("combobox", { name: "Tarea cuyo retraso quieres evaluar" }).selectOption("MIN-02")
    await dependencies.getByRole("button", { name: /^Indirectas \(/ }).click()
    await expect(dependencies.getByRole("link", { name: /^DES-01/ })).toBeVisible()
    await expect(page.getByText("Verificación de acciones correctivas", { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(2)
    expect(attemptedWrites, "The signed-in smoke check must not attempt any API write").toBe(0)
  })
})

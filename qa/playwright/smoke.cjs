const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { checkCriticalAccess } = require('./critical-access.cjs');

(async () => {
  const origin = new URL(process.env.MOTIL_QA_URL || 'https://www.motil.app');
  assert(origin.protocol === 'https:' || origin.hostname === 'localhost', 'Only HTTPS or localhost allowed');
  const browser = await chromium.launch({ headless: true, ...(process.env.MOTIL_QA_CHROMIUM_PATH ? {executablePath:process.env.MOTIL_QA_CHROMIUM_PATH} : {}) });
  try {
    for (const viewport of [{ width: 1440, height: 900, name: 'desktop' }, { width: 390, height: 844, name: 'mobile' }]) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block' });
      try {
        await context.route('**/*', route => ['GET','HEAD'].includes(route.request().method()) ? route.continue() : route.abort());
        const page = await context.newPage();
        const response = await page.goto(new URL('/auth/login', origin).toString(), { waitUntil: 'domcontentloaded', timeout: 45000 });
        assert.equal(response?.status(), 200, 'LOGIN_HTTP');
        assert.equal(new URL(page.url()).pathname, '/auth/login', 'LOGIN_ROUTE');
        for (const selector of ['#email','#password','button[type="submit"]']) {
          await page.locator(selector).waitFor({state:'visible',timeout:15000});
          assert(await page.locator(selector).isEnabled(), 'LOGIN_CONTROL_DISABLED');
        }
        for (const id of ['email','password']) assert(await page.locator('label[for="'+id+'"]').isVisible(), 'LOGIN_CONTROL_LABEL');
        await page.locator('#email').focus();
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'email', 'LOGIN_KEYBOARD_FOCUS');
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(overflow <= 2, 'LOGIN_HORIZONTAL_OVERFLOW_' + viewport.name);
        const fleet = await context.request.get(new URL('/api/maintenance/fleet-dashboard', page.url()).toString(), { maxRedirects: 0 });
        assert.equal(fleet.status(), 401, 'FLEET_PRIVATE_API_NOT_DENIED');
        const route = await context.request.get(new URL('/dashboard/mantenimiento/vehiculos', page.url()).toString(), { maxRedirects: 0 });
        assert.equal(route.status(), 307, 'FLEET_PRIVATE_ROUTE_NOT_REDIRECTED');
        const redirect = new URL(route.headers().location, page.url());
        assert.equal(redirect.origin, new URL(page.url()).origin, 'FLEET_LOGIN_REDIRECT_ORIGIN');
        assert.equal(redirect.pathname, '/auth/login', 'FLEET_LOGIN_REDIRECT_PATH');
        assert.equal(redirect.searchParams.get('redirect'), '/dashboard/mantenimiento/vehiculos', 'FLEET_LOGIN_RETURN_PATH');
        if (process.env.MOTIL_QA_HSE_OT === '1') {
          const hse = await context.request.get(new URL('/api/sostenibilidad/corrective-actions/work-orders?correctiveActionId=00000000-0000-4000-8000-000000000001', page.url()).toString(), { maxRedirects: 0 });
          assert([401,403,302,307,308].includes(hse.status()), 'HSE_PRIVATE_API_NOT_DENIED');
        }
        if (viewport.name === 'desktop') {
          await checkCriticalAccess(context.request, new URL(page.url()).origin);
          console.log('PASS anonymous critical routes and APIs, registration and session access');
        }
        console.log('PASS public login layout, keyboard and fleet access ' + viewport.name);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
})().catch(error => {
  const code=typeof error?.message==='string' && /^[A-Z0-9_]+(?:desktop|mobile)?$/.test(error.message) ? error.message : 'MOTIL_PUBLIC_BROWSER_QA_FAILED';
  console.error(code); process.exitCode = 1;
});

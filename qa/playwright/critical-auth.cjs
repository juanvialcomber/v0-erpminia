const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');
const { checkCriticalAccess } = require('./critical-access.cjs');
const { checkAssignedWorkBrowser } = require('./maintenance-mis-ot.cjs');
const { checkLaboratoryBrowser } = require('./laboratory-review.cjs');

const origin = 'http://127.0.0.1:3100';

// Start ONLY the already-built candidate with disposable local configuration.
// No production credentials, provider URLs, telemetry or real login calls.
async function startCandidate() {
  for (const file of ['.env','.env.local','.env.production','.env.production.local']) {
    assert(!existsSync(file),'LOCAL_CANDIDATE_ENV_FILE_PRESENT');
  }
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'),
    'start', '--hostname', '127.0.0.1', '--port', '3100'], {
    env: {
      PATH: process.env.PATH || '',
      HOME: process.env.HOME || '/tmp',
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'ci-placeholder',
      SUPABASE_SERVICE_ROLE_KEY: 'ci-placeholder',
    },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  let exited = false;
  child.once('exit', () => { exited = true; });
  child.once('error', () => { exited = true; });
  try {
    for (let i = 0; i < 60; i++) {
      assert(!exited, 'LOCAL_CANDIDATE_EXITED');
      try {
        const response = await fetch(origin+'/auth/login', { redirect:'manual', signal:AbortSignal.timeout(1000) });
        if (response.status === 200) {
          assert(!exited, 'LOCAL_CANDIDATE_EXITED');
          return child;
        }
      } catch { /* Server is still starting. */ }
      await delay(500);
    }
    throw new Error('LOCAL_CANDIDATE_NOT_READY');
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function checkLogin(browser, viewport) {
  const context = await browser.newContext({ viewport, locale:'es-CL', serviceWorkers:'block' });
  let mode = 'reject', requests = 0, release, seen;
  const submitted = new Promise(resolve => { seen = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  // A synthetic login response is always fulfilled locally; it never continues.
  // All other mutations and off-origin browser requests are aborted.
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (request.method() === 'POST' && url.pathname === '/api/auth/login') {
      requests++;
      seen();
      if (mode === 'reject') {
        await pending;
        return route.fulfill({ status:401, json:{error:'Credenciales inválidas'} });
      }
      return route.fulfill({ status:200, json:{success:true} });
    }
    return ['GET','HEAD'].includes(request.method()) ? route.continue() : route.abort();
  });
  try {
    const page = await context.newPage();
    const response = await page.goto(origin+'/auth/login?redirect=%2Fdashboard%2Fcompras', { waitUntil:'load' });
    assert.equal(response.status(), 200, 'LOCAL_LOGIN_HTTP');
    const email = page.locator('#email'), secret = page.locator('#password');
    const submit = page.locator('button[type="submit"]');
    // Empty required fields prevent a submission even before React hydration.
    await submit.click();
    assert.equal(await email.evaluate(el=>el.validity.valueMissing), true, 'LOGIN_REQUIRED_EMAIL');
    assert.equal(requests, 0, 'LOGIN_EMPTY_SUBMITTED');
    await email.fill('qa-fixture@example.invalid');
    await secret.fill('test-only-invalid');
    await submit.click();
    try {
      await page.locator('button[aria-busy="true"]').waitFor({state:'visible',timeout:15000});
      await Promise.race([submitted, delay(10000,undefined,{ref:false}).then(()=>{throw new Error('LOGIN_FIXTURE_NOT_RECEIVED');})]);
      assert(await submit.isDisabled(), 'LOGIN_DUPLICATE_SUBMIT_ENABLED');
      assert.equal(requests,1,'LOGIN_REQUEST_COUNT');
    } finally { release(); }
    const alert = page.getByRole('alert');
    await alert.getByText('Credenciales inválidas',{exact:true}).waitFor({state:'visible'});
    await page.locator('button[aria-busy="false"]').waitFor({state:'visible'});
    assert(await submit.isEnabled(),'LOGIN_RETRY_DISABLED');
    assert.equal(new URL(page.url()).pathname,'/auth/login','LOGIN_REJECT_NAVIGATED');
    // Even an accepted synthetic credential reply cannot enter the dashboard
    // without a real session. /api/me/access is the real candidate endpoint.
    mode = 'session';
    const sessionCheck = page.waitForResponse(r=>r.url()===origin+'/api/me/access' && r.request().method()==='GET');
    await submit.click();
    const access = await sessionCheck;
    assert.equal(access.status(),401,'LOGIN_SESSION_NOT_DENIED');
    await alert.getByText(/la sesión no pudo establecerse/).waitFor({state:'visible'});
    await page.locator('button[aria-busy="false"]').waitFor({state:'visible'});
    assert.equal(new URL(page.url()).pathname,'/auth/login','LOGIN_WITHOUT_SESSION_NAVIGATED');
    assert.equal(requests,2,'LOGIN_UNEXPECTED_REQUEST_COUNT');
    console.log('PASS synthetic login rejection, pending lock and session gate '+viewport.width);
    if (viewport.width === 1440) {
      await checkCriticalAccess(context.request, origin);
      console.log('PASS built candidate critical access routes');
    }
  } finally { release(); await context.close(); }
}

(async () => {
  // Refuse to use an unrelated already-listening server.
  try {
    await fetch(origin+'/auth/login',{signal:AbortSignal.timeout(1000)});
    throw new Error('LOCAL_PORT_ALREADY_IN_USE');
  } catch (error) {
    if (error.message === 'LOCAL_PORT_ALREADY_IN_USE') throw error;
  }
  const child = await startCandidate();
  let browser;
  try {
    browser = await chromium.launch({headless:true,
      ...(process.env.MOTIL_QA_CHROMIUM_PATH ? {executablePath:process.env.MOTIL_QA_CHROMIUM_PATH} : {})});
    for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
      await checkLogin(browser,viewport);
    }
    await checkAssignedWorkBrowser(browser);
    await checkLaboratoryBrowser(browser);
  } finally {
    try { if (browser) await browser.close(); }
    finally {
      if (child.exitCode === null && child.signalCode === null) {
        const stopped = once(child,'exit');
        child.kill();
        await stopped;
      }
    }
  }
})().catch(error => {
  // Error codes only; do not print intercepted payloads, cookies or traces.
  const code = typeof error?.message === 'string' && /^[A-Z0-9_]+$/.test(error.message)
    ? error.message : 'MOTIL_LOCAL_AUTH_BROWSER_QA_FAILED';
  console.error(code);
  process.exitCode = 1;
});

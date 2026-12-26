const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { checkFleetPayload, metricLabels, reportedDue } = require('./fleet-contract.cjs');
const { checkPurchases } = require('./purchases-contract.cjs');
const { assertDedicatedQaAccess } = require('./dedicated-identity.cjs');
const SITE = 'https://www.motil.app';
const PATH = '/dashboard/mantenimiento/vehiculos';
const API = '/api/maintenance/fleet-dashboard';
const format = value => value === null ? 'N/D' : new Intl.NumberFormat('es-CL', {maximumFractionDigits:2}).format(value);
const normalized = text => text.replace(/\u00a0|\u202f/g,' ').trim();

(async () => {
  const email = process.env.MOTIL_QA_EMAIL;
  const password = process.env.MOTIL_QA_PASSWORD;
  assert(email && password, 'QA_SECRETS_REQUIRED');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ baseURL:SITE, acceptDownloads:false, serviceWorkers:'block', locale:'es-CL', timezoneId:'America/Santiago' });
    try {
      const page = await context.newPage();
      await page.goto(SITE+'/auth/login', {waitUntil:'domcontentloaded',timeout:45000});
      assert.equal(new URL(page.url()).origin,SITE,'QA_LOGIN_ORIGIN');
      await page.locator('#email').fill(email);
      await page.locator('#password').fill(password);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL(url => url.origin===SITE && !url.pathname.startsWith('/auth/login'), {timeout:30000});
      // Login is the only permitted session mutation. All subsequent browser
      // requests are GET/HEAD, no customer state or credentials are exported.
      await context.route('**/*', route=>['GET','HEAD'].includes(route.request().method()) ? route.continue() : route.abort());
      const access = await page.request.get(SITE+'/api/me/access',{maxRedirects:0});
      assert.equal(access.status(),200,'QA_AUTH_ACCESS');
      const roleAccess = await access.json();
      assert(typeof roleAccess.isAdmin === 'boolean' && roleAccess.access && typeof roleAccess.access === 'object','QA_ACCESS_SHAPE');
      // Refuse a personal, administrative or over-scoped credential before any business read.
      assertDedicatedQaAccess(roleAccess,email);
      for (const viewport of [{width:1440,height:900,name:'desktop'},{width:390,height:844,name:'mobile'}]) {
        await page.setViewportSize(viewport);
        const resultPromise=page.waitForResponse(r=>new URL(r.url()).origin===SITE && new URL(r.url()).pathname===API &&
          r.request().method()==='GET',{timeout:30000});
        const [,response]=await Promise.all([page.goto(SITE+PATH,{waitUntil:'domcontentloaded',timeout:45000}),resultPromise]);
        assert.equal(response.status(),200,'FLEET_AUTH_READ_FAILED');
        const payload=await response.json();
        const expected=checkFleetPayload(payload);
        const fleet=page.getByRole('region',{name:'Control de flota',exact:true});
        await fleet.waitFor({state:'visible',timeout:30000});
        for (const [key,label] of Object.entries(metricLabels)) {
          const card=fleet.getByText(label,{exact:true}).locator('..');
          assert.equal(normalized(await card.locator('p').nth(1).innerText()), normalized(format(expected[key])), 'FLEET_UI_METRIC_MISMATCH_'+key);
        }
        const cards=fleet.locator('article').filter({has:page.getByRole('link',{name:'Ver ficha 360',exact:true})});
        assert.equal(await cards.count(),expected.total,'FLEET_UI_COUNT_MISMATCH');
        const order=await cards.getByRole('link',{name:'Ver ficha 360',exact:true}).evaluateAll(links=>links.map(a=>a.getAttribute('href')));
        const byId=new Map(payload.vehicles.map(v=>[PATH+'/'+encodeURIComponent(v.id)+'/ficha',v]));
        assert(order.every(href=>byId.has(href)) && new Set(order).size===order.length,'FLEET_UI_IDENTITY_MISMATCH');
        const overdue=order.map(href=>reportedDue(byId.get(href)));
        assert(!overdue.some((flag,i)=>flag && overdue.slice(0,i).includes(false)),'FLEET_UI_OVERDUE_ORDER');
        const input=fleet.getByRole('textbox',{name:'Buscar código, patente o modelo'});
        await input.fill('__MOTIL_QA_NO_MATCH_7B56A__');
        await fleet.getByText(expected.total ? 'Sin coincidencias' : 'No hay vehículos identificados',{exact:true}).waitFor({state:'visible',timeout:10000});
        assert.equal(await cards.count(),0,'FLEET_SEARCH_FILTER');
        await input.clear();
        await fleet.getByText(expected.total+' de '+expected.total+' vehículos',{exact:true}).waitFor({state:'visible',timeout:10000});
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
        assert(overflow<=2,'FLEET_UI_HORIZONTAL_OVERFLOW_'+viewport.name);
        console.log('PASS authorized Fleet 360: congruence, order, search and layout '+viewport.name);
      }
      await checkPurchases(page,SITE,roleAccess);
    } finally { await context.close(); }
  } finally { await browser.close(); }
})().catch(error => {
  // Never emit Playwright traces, response bodies, row values or credentials.
  const message=typeof error?.message==='string'&&/^(QA_|FLEET_|PURCHASES_)[A-Z0-9_a-z]+$/.test(error.message)?error.message:'MOTIL_AUTH_BROWSER_QA_FAILED';
  console.error(message); process.exitCode=1;
});

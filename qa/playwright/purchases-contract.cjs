const assert = require('node:assert/strict');

const allows = access => access.isAdmin === true || ['ED','LEC'].includes(access.access?.fin_compras);
const edits = access => access.isAdmin === true || access.access?.fin_compras === 'ED';
const count = value => Number.isSafeInteger(value) && value >= 0;
const fmt = value => value.toLocaleString('es-CL');

function checkPurchasesPayload(payload, access) {
  assert(payload && typeof payload === 'object', 'PURCHASES_INVALID_PAYLOAD');
  assert.equal(payload.canEdit, edits(access), 'PURCHASES_WRITE_PERMISSION');
  assert.equal(payload.evidenceScope?.operationalOnly,true,'PURCHASES_EVIDENCE_SCOPE');
  assert(count(payload.evidenceScope?.excludedTestReceipts),'PURCHASES_TEST_RECEIPTS');
  for (const key of ['purchaseOrders','suppliers']) assert(count(payload.canonical?.[key]),'PURCHASES_CANONICAL_COUNT');
  const operational = payload.operational;
  for (const key of ['intakeRequests','operationalOrders','receipts','invoices','accountsPayable','documents','openMatchExceptions']) {
    assert(count(operational?.[key]),'PURCHASES_OPERATIONAL_COUNT');
  }
  return [
    fmt(operational.intakeRequests)+' solicitudes registradas',
    fmt(operational.operationalOrders)+' OC operativas · '+fmt(operational.receipts)+' recepciones',
    fmt(operational.openMatchExceptions)+' excepciones de conciliación abiertas',
  ];
}
async function checkPurchases(page, site, access) {
  const api = '/api/procurement/overview';
  if (!allows(access)) {
    const denied = await page.request.get(site+api,{maxRedirects:0});
    assert.equal(denied.status(),403,'PURCHASES_UNAUTHORIZED_API');
    console.log('PASS purchases access denied; authorized display not exercised for this role');
    return;
  }
  for (const viewport of [{width:1440,height:900,name:'desktop'},{width:390,height:844,name:'mobile'}]) {
    await page.setViewportSize(viewport);
    const receipt = page.waitForResponse(r=>r.url()===site+api && r.request().method()==='GET',{timeout:30000});
    const [navigation,response] = await Promise.all([
      page.goto(site+'/dashboard/compras',{waitUntil:'domcontentloaded',timeout:45000}),receipt,
    ]);
    assert.equal(navigation?.status(),200,'PURCHASES_PAGE_HTTP');
    assert.equal(new URL(page.url()).pathname,'/dashboard/compras','PURCHASES_PAGE_ROUTE');
    assert.equal(response.status(),200,'PURCHASES_AUTH_API');
    const expected=checkPurchasesPayload(await response.json(),access);
    const summary=page.getByRole('region',{name:'Resumen para reunión',exact:true});
    for (const value of expected) await summary.getByText(value,{exact:true}).waitFor({state:'visible',timeout:15000});
    const link=page.getByRole('link',{name:edits(access)?'Nueva compra':'Ver seguimiento',exact:true});
    await link.waitFor({state:'visible',timeout:15000});
    assert.equal(await link.getAttribute('href'),'/dashboard/compras/flujo','PURCHASES_FLOW_LINK');
    if (!edits(access)) assert.equal(await page.getByRole('link',{name:'Nueva compra',exact:true}).count(),0,'PURCHASES_VIEWER_WRITE_LINK');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)<=2,'PURCHASES_HORIZONTAL_OVERFLOW');
    console.log('PASS authorized Purchases: counts, evidence scope, role and layout '+viewport.name);
  }
}
module.exports={ allows, edits, checkPurchasesPayload, checkPurchases };

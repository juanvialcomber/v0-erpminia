const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const webpack = require('next/dist/compiled/webpack/webpack-lib');
const { buildAssignedWorkActions } = require('../../lib/maintenance/my-work-priority.mjs');

const origin = 'http://mis-ot-fixture.invalid';
const repo = path.resolve(__dirname, '../..');

async function allCss(dir) {
  const files = await fs.readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(files.map(f => f.isDirectory() ? allCss(path.join(dir, f.name)) :
    f.name.endsWith('.css') ? [path.join(dir, f.name)] : []));
  return nested.flat().sort();
}

async function makeBundle(temp, surface='assigned-work') {
  // The candidate component and actual UI primitives are bundled, not imitated.
  // Next navigation is the sole local adapter: links remain real hrefs but do not
  // enter an authenticated product route when clicked in this fixture.
  const loader = path.join(temp, 'jsx-loader.cjs');
  const entry = path.join(temp, 'entry.tsx');
  const link = path.join(temp, 'link.tsx');
  await fs.writeFile(loader, `const ts=require(${JSON.stringify(require.resolve('typescript'))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;};`);
  await fs.writeFile(link, `import React from 'react'; export default React.forwardRef(function Link({href,children,...props},ref){return <a href={href} ref={ref} {...props}>{children}</a>});`);
  assert(['assigned-work','laboratory'].includes(surface),'INVALID_FIXTURE_SURFACE');
  if(surface==='laboratory')await fs.writeFile(entry, `import React from 'react'; import { createRoot } from 'react-dom/client'; import { LaboratoryReviewQueue } from ${JSON.stringify(path.join(repo,'components/production/laboratory-review-queue.tsx'))}; createRoot(document.getElementById('fixture-root')).render(<LaboratoryReviewQueue session={['fixture-org','fixture-actor']}/>);`);
  else await fs.writeFile(entry, `import React from 'react'; import { createRoot } from 'react-dom/client'; import { MobileTerrainPanel } from ${JSON.stringify(path.join(repo,'components/maintenance/mobile-terrain-panel.tsx'))}; createRoot(document.getElementById('fixture-root')).render(<MobileTerrainPanel canCreateEmergencyWorkOrder={false}/>);`);
  const compiler = webpack({
    mode:'production', target:'web', context:repo, entry, devtool:false,
    output:{path:temp,filename:'fixture.js'},
    module:{rules:[{test:/\.[cm]?tsx?$/,exclude:/node_modules/,use:[loader]}]},
    resolve:{extensions:['.tsx','.ts','.mjs','.js','.json'],modules:[path.join(repo,'node_modules'),'node_modules'],alias:{'@':repo,'next/link$':link}},
    optimization:{minimize:false},
  });
  try {
    await new Promise((resolve,reject)=>compiler.run((error,stats)=>{
      if(error) return reject(error);
      if(!stats || stats.hasErrors()) return reject(new Error('MIS_OT_FIXTURE_BUNDLE_FAILED'));
      resolve();
    }));
  } finally {
    await new Promise((resolve,reject)=>compiler.close(error=>error?reject(error):resolve()));
  }
  return await fs.readFile(path.join(temp,'fixture.js'),'utf8');
}

function makeFixture(){
  const row=(i,status,timer_status='idle')=>({id:'fixture-'+i,work_order_number:'OT-FIX-'+i,title:'Tarea sintética '+i,status,timer_status,priority:'medium',scheduled_date:'2026-12-28'});
  return {
    identityLinked:true,
    actions:buildAssignedWorkActions([row(1,'assigned'),row(2,'in_progress','running'),row(3,'paused','paused'),row(4,'in_progress')],'2026-12-28'),
    history:buildAssignedWorkActions([...Array.from({length:12},(_,i)=>row(i+10,'completed')),row(30,'cancelled')],'2026-12-28',true),
  };
}

async function exercise(browser, viewport, js, assets, cssLinks) {
  const fixture=makeFixture();
  const context=await browser.newContext({viewport,locale:'es-CL',serviceWorkers:'block'});
  const invalid=[], writes=[];
  let payload=fixture;
  await context.route('**/*', async route=>{
    const req=route.request(), url=new URL(req.url());
    if(!['GET','HEAD'].includes(req.method())){writes.push(req.method());return route.abort();}
    if(url.origin!==origin){invalid.push(url.origin);return route.abort();}
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">'+cssLinks+'</head><body><main id="fixture-root"></main><script src="/fixture.js"></script></body></html>'});
    const asset=assets.get(url.pathname);
    if(asset)return route.fulfill({contentType:asset.contentType,body:asset.body});
    if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:js});
    if(url.pathname==='/api/maintenance/my-work' && url.searchParams.get('includeHistory')==='1')return route.fulfill({status:200,json:payload});
    // Built CSS may name non-font local assets; no fetch escapes this context.
    if(url.pathname.startsWith('/_next/static/'))return route.fulfill({status:404,body:''});
    invalid.push(url.pathname);return route.abort();
  });
  try {
    const page=await context.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/',{waitUntil:'load'});
    await page.getByRole('heading',{name:'Mis OT asignadas'}).waitFor();
    await page.getByRole('button',{name:'Todas (17)',exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:/Pausar o cerrar: OT-FIX-2/}).count(),1,'MIS_OT_RUNNING_CTA');
    assert.equal(await page.getByRole('link',{name:/Reanudar o cerrar: OT-FIX-3/}).count(),1,'MIS_OT_PAUSED_CTA');
    const paused=page.getByRole('button',{name:'Pausadas (1)',exact:true});
    await paused.click();
    const resume=page.getByRole('link',{name:/Reanudar o cerrar: OT-FIX-3/});
    assert.equal(await resume.getAttribute('href'),'/dashboard/mantenimiento/ordenes-trabajo/fixture-3','MIS_OT_PAUSED_LINK');
    assert.equal(await paused.getAttribute('aria-pressed'),'true','MIS_OT_FILTER_SELECTED');
    await page.getByRole('button',{name:'Cerradas (12)',exact:true}).click();
    await page.getByRole('link',{name:/Ver historial: OT-FIX-/}).first().waitFor();
    assert.equal(await page.getByRole('link',{name:/Ver historial: OT-FIX-/}).count(),10,'MIS_OT_PAGE_SIZE');
    assert.equal(await page.getByRole('link',{name:/Pausar o cerrar:|Reanudar o cerrar:/}).count(),0,'MIS_OT_HISTORY_EXECUTION_CTA');
    await page.getByRole('button',{name:'Siguiente'}).click();
    assert.equal(await page.getByRole('link',{name:/Ver historial: OT-FIX-/}).count(),2,'MIS_OT_LAST_PAGE');
    const search=page.getByRole('searchbox',{name:'Buscar mis OT por número o nombre'});
    await search.fill('OT-FIX-21');
    assert.equal(await page.getByRole('link',{name:/Ver historial: OT-FIX-21/}).count(),1,'MIS_OT_SEARCH');
    await search.fill('NO EXISTE');
    await page.getByText('No hay OT para este filtro',{exact:true}).waitFor();
    await search.fill('');
    await page.getByRole('button',{name:'Todas (17)',exact:true}).click();
    await page.getByRole('link',{name:/Pausar o cerrar: OT-FIX-2/}).waitFor();
    const geometry=await page.evaluate(()=>{
      const root=document.querySelector('[aria-label="Trabajo asignado en terreno"]');
      const filter=root.querySelector('[aria-label="Filtrar por estado de OT"]');
      const links=[...root.querySelectorAll('a[href*="/ordenes-trabajo/"]')];
      return {overflow:document.documentElement.scrollWidth>innerWidth+1,filterOverflow:filter.scrollWidth>filter.clientWidth+1,
        narrowLink:links.some(el=>el.getBoundingClientRect().height<44),rootWidth:Math.round(root.getBoundingClientRect().width)};
    });
    assert(!geometry.overflow&&!geometry.filterOverflow&&!geometry.narrowLink&&geometry.rootWidth>0,'MIS_OT_VIEWPORT_OVERFLOW_OR_TAP_TARGET');
    payload={identityLinked:true,actions:[],history:[]};
    await page.reload();
    await page.getByText('No tienes OT asignadas',{exact:true}).waitFor();
    payload={identityLinked:false,actions:[],history:[]};
    await page.reload();
    await page.getByText('Perfil aún no vinculado',{exact:true}).waitFor();
    assert.deepEqual(writes,[],'MIS_OT_MUTATED_DATA');
    assert.deepEqual(invalid,[],'MIS_OT_UNEXPECTED_NETWORK');
    assert.deepEqual(errors,[],'MIS_OT_PAGE_ERROR');
    console.log('PASS actual Mis OT browser fixture '+viewport.width+'×'+viewport.height+' (filters, history, links, pagination, layout, no mutations)');
  } finally {await context.close();}
}

async function checkAssignedWorkBrowser(browser) {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'motil-mis-ot-'));
  try {
    const js=await makeBundle(temp);
    const staticDir=path.join(repo,'.next','static');
    const cssFiles=await allCss(staticDir);
    assert(cssFiles.length,'MIS_OT_CANDIDATE_CSS_MISSING');
    const assets=new Map();
    const urlFor=file=>'/_next/static/'+path.relative(staticDir,file).split(path.sep).join('/');
    const cssLinks=cssFiles.map(file=>'<link rel="stylesheet" href="'+urlFor(file)+'">').join('');
    for(const file of cssFiles)assets.set(urlFor(file),{body:await fs.readFile(file),contentType:'text/css'});
    const mediaDir=path.join(staticDir,'media');
    const media=await fs.readdir(mediaDir).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
    for(const name of media.filter(name=>/\.(woff2?|ttf)$/.test(name))){
      const file=path.join(mediaDir,name);
      assets.set(urlFor(file),{body:await fs.readFile(file),contentType:name.endsWith('.woff2')?'font/woff2':name.endsWith('.woff')?'font/woff':'font/ttf'});
    }
    for(const viewport of [{width:1440,height:900},{width:390,height:844}])await exercise(browser,viewport,js,assets,cssLinks);
  } finally {await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={checkAssignedWorkBrowser,makeBundle,allCss};

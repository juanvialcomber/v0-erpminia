const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {makeBundle,allCss}=require('./maintenance-mis-ot.cjs');
const {projectLabReview,parseLabReviewFilters}=require('../../lib/production/laboratory-review.mjs');

const origin='http://laboratory-fixture.invalid';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function synthetic(){
 const organizationId=uuid(1),priority=[],gates=[],facts=[],sources=new Map();
 for(let i=1;i<=20;i++){
  const family=i===13?'concentrado_muestra':'planta_turno',formula=i>13;
  const ids={organization_id:organizationId,message_id:i,attachment_id:uuid(i+100),table_index:0,row_index:0,source_family:family};
  const flags={has_formula_error:formula,has_structure_error:false,has_date_gap:false};
  priority.push({...ids,...flags,document_sample_date:'2026-01-01',whatsapp_sent_date_cl:'2026-01-02',canonical_cutoff_date:'2026-01-03',matching_content_rows:1,content_fingerprint:'synthetic-'+i,headers:['Valor'],source_cells:[formula?'#DIV/0!':0],review_queue:formula?'review_excel_formula_errors':'validate_against_canonical_by_grain',approved_for_canonical_import:false});
  gates.push({...ids,...flags,resolved_sample_date:'2026-01-01',date_resolution:'document',next_action:formula?'review_formula_error':'awaiting_canonical_source_validation',approved_for_canonical_import:false});
  if(i!==20)facts.push({...ids,sample_date_candidate:'2026-01-01',measurement_kind:family==='planta_turno'?'ley_cabeza_pct':'valor_concentrado_sin_unidad_confirmada',sample_context:family==='planta_turno'?'A':'fixture',raw_measurement:formula?'#DIV/0!':i===12?'1,25':'0',original_value:formula?'#DIV/0!':i===12?'1,25':'0',validated_for_official_use:false});
  sources.set(ids.attachment_id,{messageId:String(i),mode:i%2?'plant':'mine',available:i!==1,mimeType:'image/jpeg',sha256:i<=6?'a'.repeat(64):i<=12?'b'.repeat(64):'c'.repeat(64)});
 }
 return {organizationId,priority,gates,facts,sources};
}
async function exercise(browser,viewport,js,assets,cssLinks){
 const fixture=synthetic(),context=await browser.newContext({viewport,locale:'es-CL',serviceWorkers:'block'});
 const invalid=[],writes=[],errors=[];let mode='ok',originalRequests=0;
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(!['GET','HEAD'].includes(req.method())){writes.push(req.method());return route.abort();}
  if(url.origin!==origin){invalid.push(url.origin);return route.abort();}
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">'+cssLinks+'</head><body><main id="fixture-root"></main><script src="/fixture.js"></script></body></html>'});
  const asset=assets.get(url.pathname);
  if(asset)return route.fulfill({contentType:asset.contentType,body:asset.body});
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'application/javascript; charset=utf-8',body:js});
  if(url.pathname==='/api/produccion/quimica'&&url.searchParams.get('review')==='laboratory'){
   if(mode==='error')return route.fulfill({status:503,json:{error:'Fuente sintética no disponible'}});
   const filters=parseLabReviewFilters(url.searchParams);
   assert(filters,'LAB_FIXTURE_FILTERS');
   return route.fulfill({status:200,json:projectLabReview({...fixture,filters,sourceAvailable:mode==='ok'})});
  }
  if(url.pathname.startsWith('/api/produccion/whatsapp-evidence/')){
   originalRequests++;
   return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXn8AAAAASUVORK5CYII=','base64')});
  }
  if(url.pathname.startsWith('/_next/static/'))return route.fulfill({status:404,body:''});
  invalid.push(url.pathname);return route.abort();
 });
 try{
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  const verify=async(code,action)=>{try{return await action();}catch{throw Error('LAB_FIXTURE_'+code);}};
  await verify('NAVIGATION',()=>page.goto(origin+'/',{waitUntil:'load'}));
  await verify('HEADING',()=>page.getByRole('heading',{name:'Conciliación de ensayes',exact:true}).waitFor());
  await verify('PRIORITY_COUNT',()=>page.getByRole('button',{name:'Cotejar por grano exacto (13)',exact:true}).waitFor());
  await verify('FIRST_PAGE',()=>page.getByText('1–10 de 13',{exact:true}).waitFor());
  assert.equal(await page.getByRole('link',{name:'Original',exact:true}).count(),9,'LAB_FIXTURE_EVIDENCE_LINK_COUNT');
  const labRows=page.locator('[aria-label="Candidatos de laboratorio"] article');
  const expectedLabel='Sin contraparte en la fuente canónica disponible';
  const evidenceStats=await labRows.evaluateAll((rows,label)=>({rows:rows.length,expected:rows.filter(row=>row.textContent.includes(label)).length,states:rows.filter(row=>row.querySelector('[data-comparison-state="no_canonical_counterpart"]')).length,zeros:rows.filter(row=>row.querySelector('strong')?.textContent==='0').length}),expectedLabel);
  console.log('LAB synthetic browser DOM '+viewport.width+' '+JSON.stringify({...evidenceStats,charset:await page.evaluate(()=>document.characterSet)}));
  if(evidenceStats.expected!==10){const label=await labRows.first().locator('[data-comparison-state="no_canonical_counterpart"]').textContent().catch(()=>null);console.log('LAB public static label codepoints '+JSON.stringify({actual:label===null?null:Array.from(label,c=>c.codePointAt(0)),expected:Array.from(expectedLabel,c=>c.codePointAt(0))}));}
  assert.deepEqual(evidenceStats,{rows:10,expected:10,states:10,zeros:10},'LAB_FIXTURE_COMPARISON_CONTENT');
  const comparison=labRows.locator('[data-comparison-state="no_canonical_counterpart"]');
  await verify('NO_COUNTERPART',()=>comparison.first().waitFor({state:'visible'}));
  assert.equal(await comparison.first().textContent(),expectedLabel,'LAB_FIXTURE_COMPARISON_TEXT');
  const zero=labRows.locator('strong').filter({hasText:/^0$/});
  assert.equal(await zero.count(),10,'LAB_FIXTURE_LITERAL_ZERO_COUNT');
  await verify('LITERAL_ZERO',()=>zero.first().waitFor({state:'visible'}));
  await verify('NEXT_BUTTON',()=>page.getByRole('button',{name:'Siguiente',exact:true}).click());
  await verify('SECOND_PAGE',()=>page.getByText('11–13 de 13',{exact:true}).waitFor());
  const filter=page.getByRole('button',{name:'Errores de fórmula (7)',exact:true});
  await verify('FORMULA_FILTER',()=>filter.click());
  await verify('FORMULA_PAGE',()=>page.getByText('1–7 de 7',{exact:true}).waitFor());
  assert.equal(await filter.getAttribute('aria-pressed'),'true','LAB_FIXTURE_FILTER_SELECTION');
  await verify('REVIEW_BUTTON',()=>page.getByRole('button',{name:'Revisar',exact:true}).first().click());
  await verify('ORIGINAL_CELLS',()=>page.getByText('Celdas originales · 1',{exact:true}).click());
  await verify('FORMULA_LITERAL',()=>page.getByText('#DIV/0!',{exact:true}).first().waitFor());
  const geometry=await page.evaluate(()=>{
   const root=document.querySelector('[aria-label="Cola de conciliación de ensayes"]');
   const filter=root.querySelector('[aria-label="Filtrar cola de revisión"]');
   const controls=[...filter.querySelectorAll('button')];
   return {overflow:document.documentElement.scrollWidth>innerWidth+1,filterOverflow:filter.scrollWidth>filter.clientWidth+1,smallTarget:controls.some(el=>el.getBoundingClientRect().height<44),width:root.getBoundingClientRect().width};
  });
  assert(!geometry.overflow&&!geometry.filterOverflow&&!geometry.smallTarget&&geometry.width>0,'LAB_FIXTURE_VIEWPORT_OR_TAP_TARGET');
  await verify('ORIGINALS_COUNTS',()=>page.getByText('2 originales por huella · 12 adjuntos',{exact:true}).waitFor());
  await verify('ORIGINALS_DISCLOSURE',()=>page.getByText('Ver originales (2)',{exact:true}).click());
  const originals=page.getByRole('list',{name:'Originales únicos de ley cabeza'});
  assert.equal(await originals.getByRole('link',{name:/Abrir original único/}).count(),2,'LAB_FIXTURE_DEDUP_ORIGINALS');
  assert.equal(originalRequests,0,'LAB_FIXTURE_ORIGINAL_NOT_LAZY');
  await verify('VISUAL_INSPECTOR',()=>originals.getByRole('button',{name:'Inspeccionar original 2'}).click());
  const inspector=page.getByLabel('Inspección visual del original 2');
  await verify('VISUAL_SOURCE',()=>inspector.getByRole('img',{name:'Documento original 2 de ley cabeza'}).waitFor({state:'visible'}));
  await verify('VISUAL_LOADED',()=>page.waitForFunction(()=>{const img=document.querySelector('[aria-label="Inspección visual del original 2"] img');return img?.complete&&img?.naturalWidth>0}));
  assert.equal(originalRequests,1,'LAB_FIXTURE_ONE_ORIGINAL_REQUEST');
  await verify('VISUAL_CONFLICT',()=>inspector.getByText(/1,25 % \(1 fila\)/).waitFor());
  await verify('VISUAL_ZOOM',()=>inspector.getByRole('button',{name:'250%',exact:true}).click());
  assert.equal(await inspector.getByRole('button',{name:'250%',exact:true}).getAttribute('aria-pressed'),'true','LAB_FIXTURE_ZOOM');
  assert.equal(await inspector.getByRole('img').evaluate(el=>el.style.width),'250%','LAB_FIXTURE_ZOOM_WIDTH');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'LAB_FIXTURE_VISUAL_PAGE_OVERFLOW');
  await verify('VISUAL_CLOSE',()=>originals.getByRole('button',{name:'Inspeccionar original 2'}).click());
  assert.equal(await inspector.count(),0,'LAB_FIXTURE_VISUAL_CLOSE');

  await verify('ORIGINALS_COLLAPSE',()=>page.getByText('Ver originales (2)',{exact:true}).click());
  await verify('GRAIN_GROUP',()=>page.getByText('Ver fechas y turnos',{exact:true}).click());
  await verify('GRAIN_CANDIDATES',()=>page.getByRole('button',{name:'Ver candidatos 01/01/2026 turno A'}).click());
  await verify('GRAIN_EXACT_FILTER',()=>page.getByText('Filtro exacto: 01/01/2026 · Turno A',{exact:true}).waitFor());
  await verify('GRAIN_EXACT_COUNT',()=>page.getByText('1–10 de 12',{exact:true}).waitFor());
  await verify('GRAIN_CLEAR',()=>page.getByRole('button',{name:'Quitar filtro de turno',exact:true}).click());
  assert.equal(await page.getByText('Filtro exacto: 01/01/2026 · Turno A',{exact:true}).count(),0,'LAB_FIXTURE_GRAIN_CLEAR');
  mode='error';await page.reload();await verify('ERROR_STATE',()=>page.getByText('No se pudo verificar la cola',{exact:true}).waitFor());
  assert.equal(await page.getByText('Filas para revisar',{exact:true}).count(),0,'LAB_FIXTURE_ERROR_SHOWS_COUNTS');
  mode='unavailable';await page.reload();await verify('UNAVAILABLE_STATE',()=>page.getByText('Fuentes no disponibles',{exact:true}).waitFor());
  assert.equal(await page.getByText('Filas para revisar',{exact:true}).count(),0,'LAB_FIXTURE_UNAVAILABLE_SHOWS_COUNTS');
  assert.deepEqual(writes,[],'LAB_FIXTURE_MUTATED_DATA');assert.deepEqual(invalid,[],'LAB_FIXTURE_UNEXPECTED_NETWORK');assert.deepEqual(errors,[],'LAB_FIXTURE_PAGE_ERROR');
  console.log('PASS actual laboratory review browser fixture '+viewport.width+'×'+viewport.height+' (priority, filters, source errors, exact evidence, compact layout, no mutations)');
 }finally{await context.close();}
}

async function checkLaboratoryBrowser(browser){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'motil-laboratory-qa-'));
 try{
  const js=await makeBundle(temp,'laboratory'),staticDir=path.resolve(__dirname,'../../.next/static');
  const cssFiles=await allCss(staticDir);assert(cssFiles.length,'LAB_FIXTURE_CSS_MISSING');
  const assets=new Map(),urlFor=file=>'/_next/static/'+path.relative(staticDir,file).split(path.sep).join('/');
  const cssLinks=cssFiles.map(file=>'<link rel="stylesheet" href="'+urlFor(file)+'">').join('');
  for(const file of cssFiles)assets.set(urlFor(file),{body:await fs.readFile(file),contentType:'text/css'});
  const mediaDir=path.join(staticDir,'media');
  const media=await fs.readdir(mediaDir).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
  for(const name of media.filter(name=>/\.(woff2?|ttf)$/.test(name))){
   const file=path.join(mediaDir,name);
   assets.set(urlFor(file),{body:await fs.readFile(file),contentType:name.endsWith('.woff2')?'font/woff2':name.endsWith('.woff')?'font/woff':'font/ttf'});
  }
  for(const viewport of [{width:1440,height:900},{width:390,height:844}])await exercise(browser,viewport,js,assets,cssLinks);
 }finally{await fs.rm(temp,{recursive:true,force:true});}
}
module.exports={checkLaboratoryBrowser};

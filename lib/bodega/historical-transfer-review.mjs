export const PARSER_VERSION='transfer-review-v1';
export const MAX_SHEET_ROWS=2000;
export const MAX_SHEETS=20;
export const MAX_COLUMNS=50;
export const MAX_CANDIDATES=1000;
const text=v=>v==null?null:String(v).trim().replace(/\s+/g,' ').slice(0,240)||null;
const normalize=v=>(text(v)||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const normalizeSku=v=>(text(v)||'').toUpperCase();
const aliases={
 sku:['codigo','cod producto','codigo producto','sku','cod'],
 description:['producto','descripcion','detalle','material','articulo','repuesto'],
 quantity:['cantidad','cant','qty','unidades','cantidad enviada','cantidad traslado'],
 origin:['origen','desde','bodega origen','sale de','despacho'],
 destination:['destino','hacia','bodega destino','entrega','recepcion'],
 unit:['unidad','u m','um','unidad medida'],
 date:['fecha','fecha traslado','fecha despacho'],
 reference:['referencia','folio','n solicitud','solicitud','numero','nro']
};
const value=c=>typeof c==='object'&&c!==null&&'v' in c?c.v:c;
function header(cells) {
 const h=cells.map(c=>normalize(value(c)));
 const groups=Object.fromEntries(Object.entries(aliases).map(([key,words])=>[key,h.flatMap((v,i)=>words.includes(v)?[i]:[])]));
 if(groups.quantity.length!==1||(!groups.sku.length&&!groups.description.length)) return null;
 if(Object.values(groups).some(v=>v.length>1)) return null;
 return Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v[0]??-1]));
}
export function strictQuantity(cell) {
 if(cell&&typeof cell==='object'&&cell.f) return null;
 const v=value(cell);
 if(typeof v==='number') return Number.isFinite(v)&&v>0&&v<1e12?v:null;
 if(typeof v!=='string') return null;
 const s=v.trim();
 // A separated thousands/decimal pattern can be ambiguous: never guess.
 if(!/^[0-9]+(?:,[0-9]{1,6})?$/.test(s)||/^[0-9]{1,3},[0-9]{3}$/.test(s)) return null;
 const n=Number(s.replace(',','.'));
 return Number.isFinite(n)&&n>0&&n<1e12?n:null;
}
function validDateText(v){
 if(typeof v!=='string')return false;
 const s=v.trim(),iso=s.match(/^(\d{4})-(\d{2})-(\d{2})$/),local=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
 const parts=iso?[Number(iso[1]),Number(iso[2]),Number(iso[3])]:local?[Number(local[3]),Number(local[2]),Number(local[1])]:null;
 if(!parts)return false;const [y,m,d]=parts,dt=new Date(Date.UTC(y,m-1,d));return y>=1900&&y<=2100&&dt.getUTCFullYear()===y&&dt.getUTCMonth()===m-1&&dt.getUTCDate()===d;
}
export function parseTransferSheets(sheets,filename) {
 const rows=[],warnings=[];
 if(sheets.length>MAX_SHEETS) warnings.push('sheet_limit_exceeded');
 for(const sheet of sheets.slice(0,MAX_SHEETS)){
  if(sheet.truncated||sheet.hidden) warnings.push((sheet.hidden?'hidden_sheet:':'sheet_limit:')+sheet.name);
  let columns=null,start=-1;
  for(let i=0;i<Math.min(30,sheet.matrix.length);i++){
   const h=header(sheet.matrix[i]||[]);
   if(h){columns=h;start=i;break;}
  }
  if(!columns){warnings.push('header_not_verified:'+sheet.name);continue;}
  for(let i=start+1;i<sheet.matrix.length;i++){
   const cells=sheet.matrix[i]||[];
   if(header(cells)) continue; // repeated page header
   const get=k=>columns[k]<0?undefined:cells[columns[k]];
   const sku=text(value(get('sku'))),description=text(value(get('description'))),rawQuantity=text(value(get('quantity')));
   if(!sku&&!description&&!rawQuantity) continue;
   if(['total','subtotal','totales'].includes(normalize(sku||description))) {warnings.push('total_row_excluded:'+sheet.name+':'+(i+1));continue;}
   if(rows.length>=MAX_CANDIDATES){warnings.push('candidate_limit_exceeded');return {rows,warnings:[...new Set(warnings)],sheetCount:sheets.length};}
   const quantity=strictQuantity(get('quantity')),origin=text(value(get('origin'))),destination=text(value(get('destination'))),unit=text(value(get('unit')));
   const dateValue=value(get('date')),reference=text(value(get('reference')));
   const reasons=[];
   if(!sku)reasons.push('sku_missing');
   if(quantity===null)reasons.push(get('quantity')?.f?'quantity_formula':'quantity_missing_or_ambiguous');
   if(!origin)reasons.push('origin_not_explicit');
   if(!destination)reasons.push('destination_not_explicit');
   if(!unit)reasons.push('unit_missing');
   if(dateValue==null)reasons.push('date_missing');
   if(typeof dateValue==='number')reasons.push('date_serial_unverified');
   else if(dateValue!=null&&!validDateText(dateValue))reasons.push('date_format_unverified');
   if(!reference)reasons.push('reference_missing');
   if(sheet.hidden||sheet.hiddenRows?.includes(i)||Object.values(columns).some(col=>sheet.hiddenColumns?.includes(col)))reasons.push('hidden_source');
   for(const k of ['sku','origin','destination','unit','date','reference'])if(get(k)?.f)reasons.push(k+'_formula');
   rows.push({sheet:sheet.name,row:i+1,sku,description,quantity,rawQuantity,origin,destination,unit,dateReference:text(dateValue),reference,
    originHint:origin?null:'Carpeta Traslados de Stgo (no verificado)',destinationHint:destination?null:text(filename),reasons});
  }
 }
 if(!rows.length)warnings.push('no_candidate_rows');
 return {rows,warnings:[...new Set(warnings)],sheetCount:sheets.length};
}
function uniqueMatch(values,predicate){const selected=values.filter(predicate);return selected.length===1?selected[0]:null;}
export function classifyTransferRows(parsed,catalog,warehouses){
 const rows=parsed.rows.map(row=>{
  const product=uniqueMatch(catalog,p=>p.normalized_sku===normalizeSku(row.sku));
  const matchWarehouse=label=>label?uniqueMatch(warehouses,w=>w.code===label||normalize(w.name)===normalize(label)):null;
  const from=matchWarehouse(row.origin),to=matchWarehouse(row.destination);
  const reasons=[...row.reasons];
  if(!product) reasons.push('sku_not_uniquely_matched');
  if(product&&(!row.unit||normalize(row.unit)!==normalize(product.unit)))reasons.push('unit_not_verified');
  if(!from)reasons.push('origin_not_matched');
  if(!to)reasons.push('destination_not_matched');
  if(from&&to&&from.id===to.id)reasons.push('same_warehouse');
  return {...row,canonicalProductId:product?.id??null,originWarehouseCode:from?.code??null,destinationWarehouseCode:to?.code??null,reasons:[...new Set(reasons)],state:reasons.length?'review_required':'structured_candidate'};
 });
 return {rows,warnings:parsed.warnings,sheetCount:parsed.sheetCount,candidateCount:rows.length,reviewCount:rows.filter(r=>r.state==='review_required').length,status:parsed.warnings.length||rows.some(r=>r.state==='review_required')?'review_required':'classified'};
}

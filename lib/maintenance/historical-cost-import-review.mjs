// Validation only. Never converts a malformed or missing amount to zero.
const norm=v=>String(v??'').trim().replace(/\s+/g,' ');
const header=v=>norm(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
export function parseHistoricalCostCsv(text){
 const result=[];let row=[],cell='',quoted=false;
 const endCell=()=>{row.push(cell);cell='';};
 const endRow=()=>{endCell();if(row.some(c=>String(c).trim()))result.push(row);row=[];};
 const input=String(text??'').replace(/^\uFEFF/,'');
 for(let i=0;i<input.length;i++){const c=input[i];if(quoted){if(c==='"'){if(input[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}
 else if(c==='"'){if(cell!=='')throw Error('CSV_INVALID_QUOTE');quoted=true;}else if(c===';')endCell();else if(c==='\n'||c==='\r'){if(c==='\r'&&input[i+1]==='\n')i++;endRow();}else cell+=c;}
 if(quoted)throw Error('CSV_UNCLOSED_QUOTE');if(cell||row.length)endRow();return result;
}
const aliases={work_order_number:['ot','orden_trabajo','orden_de_trabajo','work_order','work_order_number','wo'],asset_code:['activo','codigo_activo','asset_code'],completion_date:['fecha_cierre','completion_date','fecha'],actual_cost:['costo_total','actual_cost','costo_real','costo'],parts_cost:['partes','parts_cost','repuestos'],labor_cost:['mano_obra','labor_cost','labor'],notes:['observaciones','notes','comentarios','detalle']};
function amount(value){
 if(value==null||String(value).trim()==='')return {provided:false,valid:true};
 if(typeof value==='number')return {provided:true,valid:Number.isFinite(value)&&value>=0};
 const input=norm(value);
 if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(input))return {provided:true,valid:false};
 return {provided:true,valid:Number.isFinite(Number(input.replace(/\./g,'').replace(',','.')))};
}
export function inspectHistoricalCostRows(grid){
 if(!Array.isArray(grid)||grid.length<2)return [];
 const headers=grid[0].map(header),columns={};
 for(const [key,names] of Object.entries(aliases)){
   const indices=headers.map((value,index)=>names.includes(value)?index:-1).filter(i=>i>=0);
   if(indices.length>1)throw Error('AMBIGUOUS_IMPORT_HEADER');columns[key]=indices[0]??-1;
 }
 if(columns.work_order_number<0)throw Error('MISSING_OT_HEADER');
 return grid.slice(1).filter(row=>Array.isArray(row)&&row.some(x=>String(x??'').trim())).map(row=>{
  const work_order_number=norm(row[columns.work_order_number]),asset_code=norm(row[columns.asset_code])||null;
  const costs=['actual_cost','parts_cost','labor_cost'].map(key=>amount(row[columns[key]]));
  const valid=Boolean(work_order_number)&&work_order_number.length<=100&&costs.every(x=>x.valid)&&costs.some(x=>x.provided);
  return {work_order_number,asset_code,valid};
 });
}


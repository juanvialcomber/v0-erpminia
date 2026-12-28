// Document-only comparison. Never mixes two workbooks, currencies, or periods.
const MONTHS=['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const MONTH_COLS='DEFGHIJKLMNO';
const normalize=s=>String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
const categories=[
 ['mines','Minas','Costo minas'],
 ['geology','Geología','Costo geología'],
 ['plant','Planta','Costo planta'],
 ['freight','Flete y manejo','Costo flete y manejo venta directa'],
 ['maintenance','Mantención','Costo mantención (equipos móviles y estacionarios)'],
 ['warehouse','Bodega y abastecimiento','Costo bodega / abastecimiento'],
 ['pryma','PRYMA','Costo PRYMA'],
 ['other','Otros operacionales','Otros costos operacionales'],
 ['administration','Administración','Total gastos de administración'],
];
export const budgetCostMonths=MONTHS.map((label,index)=>({label:label+' 2027',value:index+1}));

function verifiedCellReader(sheet){
 const cells=new Map();const duplicate=new Set();
 for(const c of sheet?.cells??[]){if(cells.has(c.address))duplicate.add(c.address);cells.set(c.address,c);}
 const cache=new Map(),visiting=new Set();
 // Only a narrowly supported, deterministic formula plus its stored numeric
 // result can establish a value. Blank inputs never become zero.
 const number=cell=>typeof cell?.rawNumber==='number'&&Number.isFinite(cell.rawNumber)&&Math.abs(cell.rawNumber)<=Number.MAX_SAFE_INTEGER&&!cell.error?cell.rawNumber:null;
 function read(address){
  if(duplicate.has(address)||visiting.has(address)||visiting.size>=64)return null;
  if(cache.has(address))return cache.get(address);
  const c=cells.get(address),stored=number(c);
  if(stored===null)return null;
  if(!c.formula){const value={amount:stored,kind:'input'};cache.set(address,value);return value;}
  visiting.add(address);
  let value=null;
  try {
   const f=String(c.formula).replace(/^=/,'').replaceAll('$','').replace(/\s+/g,'').toUpperCase();
   const col=/^[A-Z]+/.exec(address)?.[0];
   if(!col||f.length>600)throw Error('unsupported');
   const get=ref=>{
    if(!new RegExp('^'+col+'[1-9][0-9]*$').test(ref))throw Error('unsupported');
    const v=read(ref);if(!v)throw Error('missing');return v.amount;
   };
   let result;
   const range=/^SUM\(([A-Z]+)([1-9][0-9]*):([A-Z]+)([1-9][0-9]*)\)$/.exec(f);
   if(range){
    const a=Number(range[2]),b=Number(range[4]);if(range[1]!==col||range[3]!==col||b<a||b-a>200)throw Error('unsupported');
    result=0;for(let i=a;i<=b;i++)result+=get(col+i);
   }else{
    const tokens=f.match(/[A-Z]+[1-9][0-9]*|[+*/-]/g)??[];
    if(tokens.join('')!==f||tokens.length===0||tokens.length%2===0)throw Error('unsupported');
    let total=0,sign=1,term=get(tokens[0]);
    for(let i=1;i<tokens.length;i+=2){const operand=get(tokens[i+1]);const op=tokens[i];
     if(op==='*')term*=operand;else if(op==='/'){if(operand===0)throw Error('zero');term/=operand;}
     else if(op==='+'||op==='-'){total+=sign*term;sign=op==='+'?1:-1;term=operand;}else throw Error('unsupported');
    }
    result=total+sign*term;
   }
   if(Number.isFinite(result)&&Math.abs(result-stored)<=Math.max(0.005,Math.abs(result)*Number.EPSILON*16))value={amount:stored,kind:'formula'};
  }catch {value=null;}finally{visiting.delete(address);}
  cache.set(address,value);return value;
 }
 return {cells,duplicate,read};
}
function workbookSheet(book,name){
 const found=(book?.sheets??[]).filter(s=>s.name===name);
 if(found.length!==1)return null;
 const reader=verifiedCellReader(found[0]);
 const value=address=>reader.duplicate.has(address)?null:reader.cells.get(address)?.value??null;
 const headers=[...reader.cells.keys()].filter(address=>/^B[1-9][0-9]*$/.test(address)&&normalize(value(address))==='concepto');
 const matches=headers.filter(address=>{
  const row=address.slice(1);
  return normalize(value('C'+row))==='unidad'&&budgetCostMonths.every((m,i)=>normalize(value(MONTH_COLS[i]+row))===normalize(m.label));
 });
 if(matches.length!==1)return null;
 return {value,read:reader.read,addresses:[...reader.cells.keys()]};
}

export function budgetCostControl(book,month,today){
 if(!Number.isInteger(month)||month<1||month>12||typeof today!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(today))return null;
 const plan=workbookSheet(book,'Ppto Original 2027'),real=workbookSheet(book,'Real 2027');
 const date=Date.parse(today+'T12:00:00Z');
 if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==today)return null;
 const period='2027-'+String(month).padStart(2,'0');
 const monthState=today.slice(0,7)<period?'future':today.slice(0,7)===period?'open':'elapsed';
 const col=MONTH_COLS[month-1],pick=(sheet,label)=>{
  if(!sheet)return null;
  const rows=sheet.addresses.filter(a=>/^B[1-9][0-9]*$/.test(a)&&normalize(sheet.value(a))===normalize(label));
  if(rows.length!==1||sheet.value('C'+rows[0].slice(1))!=='US$')return null;
  const address=col+rows[0].slice(1),datum=sheet.read(address);
  return datum?{...datum,address}:null;
 };
 const rows=categories.map(([key,label,sourceLabel])=>{
  const budget=pick(plan,sourceLabel);
  const actual=monthState==='future'?null:pick(real,sourceLabel);
  const comparison=monthState==='elapsed'&&budget!==null&&actual!==null;
  const gap=comparison?actual.amount-budget.amount:null;
  return {key,label,budget,actual,gap,percent:comparison&&budget.amount>0?actual.amount/budget.amount*100:null};
 });
 return {period,monthState,layout:plan&&real?'matched':'unverified',rows,completeBudget:rows.filter(r=>r.budget!==null).length,completeActual:rows.filter(r=>r.actual!==null).length,comparable:rows.filter(r=>r.gap!==null).length};
}

const historicalCategories=[
 ['cost_administration_including_sales','Administración y ventas'],['cost_plant','Planta'],
 ['cost_peumo','Peumo'],['cost_don_jaime','Don Jaime'],['cost_exploration','Exploración']
];
export function historicalDepartmentCosts(master){
 const metrics=master?.metrics??[];
 const eligible=m=>m.domain==='finance'&&m.unit==='CLP'&&m.sheet==='COMPARATIVO'&&!m.provisional&&typeof m.value==='number'&&Number.isFinite(m.value)&&m.period&&/^\d{4}-\d{2}-01$/.test(m.period);
 const periods=metrics.filter(m=>m.code==='cost_total_management'&&eligible(m)).map(m=>m.period).sort();
 const period=periods.at(-1);
 if(!period||!master?.document?.source_file)return null;
 const find=code=>{
   const all=metrics.filter(m=>m.period===period&&m.code===code);
   return all.length===1&&eligible(all[0])?all[0]:null;
 };
 const rows=historicalCategories.map(([code,label])=>{const m=find(code);return {code,label,value:m?.value??null,id:m?.id??null};});
 const total=find('cost_total_management');
 const reconciled=total!==null&&rows.every(r=>r.value!==null)&&Math.abs(rows.reduce((s,r)=>s+r.value,0)-total.value)<0.01;
 return {source:master.document.source_file,period,rows,total:total?.value??null,reconciled};
}

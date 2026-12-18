import {isInvoiceCurrency} from '../procurement/invoice-currency.mjs';
import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {isLaudusOrderId} from '../finance/laudus-order-trace.mjs';

export const FINANCE_RADAR_PROMPT='¿Qué vencimientos de Laudus debe revisar Finanzas hoy?';
export const FINANCE_CURRENCY_REVIEW_HREF='/dashboard/finanzas/conciliacion#moneda-laudus';
export const FINANCE_LAUDUS_CRITICAL_TITLE='Inconsistencias graves de Laudus';
const SCALE=10n**12n;
const BUCKETS=['overdue','today','week','month','later','undated'];
const dayMs=86_400_000;
const relativeDay=(value,day)=>Math.round((Date.parse(value+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/dayMs);
const blank=()=>Object.fromEntries(BUCKETS.map(key=>[key,{count:0,amount:0n}]));
const safeLabel=value=>typeof value==='string'?value.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,90):'';

export function isFinanceRadarQuestion(question) {
  if(typeof question!=='string')return false;
  const text=question.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if (/\b(factura|oc|vale)\s+(?:n[ºo.]?\s*)?\d|\brpr\b/.test(text))return false;
  if (/\blaudus\b/.test(text) && /\b(inconsistencias?|sin moneda|errores graves|moneda faltante)\b/.test(text)) return true;
  if (/\b(radar|agenda|calendario|panorama)\s+(de\s+)?(vencimientos|tesoreria)\b/.test(text))return true;
  return /\b(esta semana|proximos (7|siete) dias|hoy|vencid[oa]s?)\b/.test(text)
    && /\b(vencimientos|cuentas por pagar|facturas|pagos|tesoreria)\b/.test(text)
    && /\b(revisar|revision|que|cuales|muestra|resume|ver|prioridad)\b/.test(text);
}

function quantum(value) {
  if (typeof value!=='string'||!/^\d{1,24}(\.\d{1,12})?$/.test(value))return null;
  const [base,fraction='']=value.split('.');
  const units=BigInt(base)*SCALE+BigInt(fraction.padEnd(12,'0'));
  return units>0n?units:null;
}
function exactMoney(m,currency) {
  const decimal=String(m%SCALE).padStart(12,'0').replace(/0+$/,'');
  return currency+' '+(m/SCALE).toLocaleString('es-CL')+(decimal?','+decimal:'');
}
function bucketFor(due,day) {
  if(!isCalendarDate(due))return 'undated';
  const lag=relativeDay(due,day);
  return lag<0?'overdue':lag===0?'today':lag<=7?'week':lag<=30?'month':'later';
}
const trial=value=>/^UAT-/i.test(safeLabel(value));

export function buildFinanceReviewRadar(cutoff,rows,expected,sync,confirmedClpCount=0,confirmationsUnavailable=false) {
  if (!isCalendarDate(cutoff)||!Array.isArray(rows)||!Number.isSafeInteger(expected)||expected<0
    || rows.length!==expected) return {state:'unavailable'};
  const currencies=new Map(),seen=new Set();let testExcluded=0,invalidDueCount=0,unknownCurrencyCount=0;
  const review=[],currencyCases=[];
  for (const row of rows) {
    const currency=row?.currency,id=row?.purchase_invoice_external_id;
    if (trial(row?.doc_number)||trial(row?.supplier_name)) {testExcluded++;continue;}
    const amount=quantum(row?.outstanding_amount);
    if (!isLaudusOrderId(id)||seen.has(id)||amount===null||!['unpaid','partially_paid'].includes(row.payment_status)) return {state:'unavailable'};
    seen.add(id);
    if(!isInvoiceCurrency(currency)) {
      unknownCurrencyCount++;
      if(currencyCases.length<3)currencyCases.push({id,folio:safeLabel(row.doc_number)});
      continue;
    }
    const bucket=bucketFor(row.due_date,cutoff);
    if (bucket==='undated'&&row.due_date!==null)invalidDueCount++;
    const group=currencies.get(currency)??blank();
    group[bucket].count++;
    group[bucket].amount+=amount;
    currencies.set(currency,group);
    if(currency==='CLP'&&['overdue','today','week','undated'].includes(bucket)){
      review.push({id,date:row.due_date,bucket,amount,verifiedClp:row.verifiedClp===true,folio:safeLabel(row.doc_number),supplier:safeLabel(row.supplier_name)});
    }
  }
  // One case per available signal first, then other explicitly dated cases.
  // CLP amounts are compared only within the same currency and priority type.
  const byAmount=(a,b)=>a.amount===b.amount?a.id.localeCompare(b.id):a.amount>b.amount?-1:1;
  const byDue=(a,b)=>a.date.localeCompare(b.date)||byAmount(a,b);
  const pick=(bucket,sort)=>review.filter(row=>row.bucket===bucket).sort(sort)[0];
  const candidates=new Map();
  for (const row of [pick('today',byAmount),pick('overdue',byAmount),pick('week',byDue),pick('undated',byAmount),
    ...review.filter(row=>row.bucket!=='undated').sort(byDue)]) if(row&&!candidates.has(row.id))candidates.set(row.id,row);
  const verifiedSync=typeof sync==='string'&&Number.isFinite(Date.parse(sync))?sync:null;
  return {
    state:'available',cutoff,sync:verifiedSync,testExcluded,invalidDueCount,unknownCurrencyCount,currencyCases,confirmedClpCount,confirmationsUnavailable,review:[...candidates.values()].slice(0,3).map(row=>({
      id:row.id,date:row.bucket==='undated'?null:row.date,folio:row.folio,supplier:row.supplier,verifiedClp:row.verifiedClp,bucket:row.bucket,amount:exactMoney(row.amount,'CLP'),
    })),
    currencies:[...currencies.entries()].sort(([a],[b])=>(a==='CLP'?-1:b==='CLP'?1:a.localeCompare(b))).map(([currency,group])=>({
      currency,buckets:Object.fromEntries(BUCKETS.map(key=>[key,{count:group[key].count,amount:exactMoney(group[key].amount,currency)}])),
    })),
  };
}

export function financeRadarHref(id) {
  return isLaudusOrderId(id)?'/dashboard/finanzas/compras?facturaId='+id+'#consulta-laudus':null;
}
export function financeCurrencyCaseHref(id) {
  return isLaudusOrderId(id)?'/dashboard/finanzas/conciliacion?monedaFactura='+id+'#moneda-laudus':null;
}
export function verifyFinanceRadarLink(ref) {
  if(ref?.source==='motil_finance_currency_case'&&typeof ref.href==='string'){
    const match=/^\/dashboard\/finanzas\/conciliacion\?monedaFactura=([1-9]\d{0,23})#moneda-laudus$/.exec(ref.href);
    if(!match||financeCurrencyCaseHref(match[1])!==ref.href)return null;
    return {source:ref.source,href:ref.href,label:'Revisar moneda · ID '+match[1]};
  }
  if(ref?.source==='motil_finance_currency_queue'&&ref.href===FINANCE_CURRENCY_REVIEW_HREF){
    return {source:ref.source,href:ref.href,label:'Abrir bandeja de moneda Laudus'};
  }
  if(ref?.source!=='motil_finance_radar_invoice'||typeof ref.href!=='string')return null;
  const match=/^\/dashboard\/finanzas\/compras\?facturaId=([1-9]\d{0,23})#consulta-laudus$/.exec(ref.href);
  if(!match||financeRadarHref(match[1])!==ref.href)return null;
  return {source:'motil_finance_radar_invoice',href:ref.href,label:'Abrir factura Laudus '+match[1]};
}

export function renderFinanceReviewRadar(radar) {
  if(radar.state!=='available')return 'No pude verificar todos los saldos abiertos de Laudus para este radar. No muestro un total parcial como si fuera completo ni interpreto la falta de datos como cero.';
  const {cutoff,sync,currencies,review,testExcluded,invalidDueCount,unknownCurrencyCount,currencyCases}=radar;
  const stamp=sync
    ?new Intl.DateTimeFormat('es-CL',{dateStyle:'short',timeStyle:'short',timeZone:'America/Santiago'}).format(new Date(sync)):'sin fecha verificable';
  const lines=[];
  if(unknownCurrencyCount) {
    lines.push(FINANCE_LAUDUS_CRITICAL_TITLE,
      'Sin moneda verificable: '+unknownCurrencyCount+' '+(unknownCurrencyCount===1?'factura con saldo abierto':'facturas con saldo abierto')+'. La consulta no permite distinguir si el dato falta en el documento o en la integración; se excluye de todos los importes.',
      'Regla en MOTIL: sin moneda explícita del documento y coincidente con la OC no se registra la factura por Compras. No se presume CLP ni se toma el saldo de Laudus como obligación aprobada, conciliación o autorización de pago.',
      'Cómo resolverlo: Finanzas verifica la moneda en el documento original. Si el original indica CLP, Daniel puede confirmarlo factura por factura en la bandeja. No cambia Laudus ni autoriza un pago.'
    );
    if(currencyCases.length)lines.push('Facturas para comprobar (muestra): '+currencyCases.map(row=>(row.folio?'Factura '+row.folio+' · ':'')+'ID Laudus '+row.id).join(' / ')+'.');
  }
  lines.push(
    'Radar de vencimientos Laudus · jornada Chile '+cutoff+'.',
    'Última sincronización informada en la fuente de facturas: '+stamp+'. No acredita que todas las partidas tengan el mismo corte.',
  );
  if(radar.confirmationsUnavailable)lines.push('No pude verificar las confirmaciones de moneda en MOTIL. No incluí como CLP ningún saldo sin moneda de origen.');
  if(radar.confirmedClpCount)lines.push('CLP confirmado con respaldo en MOTIL: '+radar.confirmedClpCount+' factura(s) incluidas en el radar, sin conversión. Laudus sigue mostrando el dato de origen.');
  if(!currencies.length) lines.push(unknownCurrencyCount
    ?'Hay saldos abiertos, pero ninguno tiene moneda verificable en esta consulta.'
    :'La consulta completa no encontró saldos abiertos positivos en su alcance.');
  for(const {currency,buckets:b} of currencies) {
    const show=(label,value)=>label+': '+value.amount+' ('+value.count+')';
    lines.push(currency+' · '+[
      show('vencidas antes de hoy',b.overdue),show('vencen hoy',b.today),show('próximos 7 días desde mañana',b.week),
      show('días 8–30',b.month),show('después de 30 días',b.later),show('sin vencimiento verificable',b.undated),
    ].join(' · ')+'.');
  }
  if(testExcluded||invalidDueCount) lines.push(
    [testExcluded?testExcluded+' registros rotulados UAT excluidos.':null,invalidDueCount?invalidDueCount+' fechas inválidas agrupadas como no verificables.':null].filter(Boolean).join(' ')
  );
  if(review.length) {
    const label={today:'vence hoy',overdue:'vencida',week:'vence en los próximos 7 días',undated:'fecha sin verificar'};
    lines.push('Hasta tres facturas CLP para revisar por estas señales. No es un orden de pago:');
    for(const row of review) lines.push('• '+(row.folio?'Factura '+row.folio:'Factura sin folio')+' · ID Laudus '+row.id+(row.supplier?' · '+row.supplier:'')+' · '+row.amount+(row.verifiedClp?' (moneda confirmada en MOTIL)':'')+' · '+label[row.bucket]+(row.date?' ('+row.date+')':'')+'.');
  }
  if(currencies.some(g=>g.buckets.undated.count>0))lines.push('Siguiente paso: confirmar fechas faltantes con el documento de origen antes de incluir esos saldos en caja.');
  else if(review.length)lines.push('Siguiente paso: abrir las facturas, revisar el respaldo de la compra o servicio y contrastar los pagos con banco.');
  lines.push('Son saldos observados por moneda, no CxP aprobadas en MOTIL, flujo bancario ni autorización de pago. No se suman monedas.');
  return lines.join('\n\n');
}

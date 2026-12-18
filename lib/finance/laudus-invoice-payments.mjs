export const LAUDUS_PAYMENT_PREVIEW_LIMIT=20;

const paymentKey=value=>typeof value==='string'&&/^[1-9]\d{0,23}$/.test(value);
const validCurrency=value=>typeof value==='string'&&/^[A-Z]{3}$/.test(value);
const validAmount=value=>typeof value==='string'&&/^-?\d{1,30}(?:\.\d{1,12})?$/.test(value);

export function sourceInvoicePaymentPreview(allocations,total,payments,invoiceCurrency){
  if(!Array.isArray(allocations)||!Array.isArray(payments)||!Number.isSafeInteger(total)||total<0||
    allocations.length!==Math.min(total,LAUDUS_PAYMENT_PREVIEW_LIMIT)) throw new Error('Cobertura de aplicaciones no verificable');
  const byId=new Map(), duplicated=new Set();
  for(const payment of payments){
    if(!paymentKey(payment.externalId))continue;
    if(byId.has(payment.externalId))duplicated.add(payment.externalId);
    else byId.set(payment.externalId,payment);
  }
  return {
    total,truncated:total>allocations.length,
    rows:allocations.map(allocation=>{
      const id=paymentKey(allocation.paymentId)?allocation.paymentId:null;
      const header=id&&!duplicated.has(id)?byId.get(id):null;
      const comparable=validCurrency(allocation.currency)&&allocation.currency===invoiceCurrency;
      return {
        paymentId:id,
        sourceDate:typeof header?.issuedAt==='string'&&/^\d{4}-\d{2}-\d{2}/.test(header.issuedAt)?header.issuedAt.slice(0,10):null,
        headerVerified:Boolean(header),
        depositFlag:typeof header?.deposited==='boolean'?header.deposited:null,
        currency:validCurrency(allocation.currency)?allocation.currency:null,
        applied:comparable&&validAmount(allocation.applied)?allocation.applied:null,
        amountState:!comparable?'currency_unverified':validAmount(allocation.applied)?'reported':'amount_missing',
      };
    }),
  };
}
export function formatLaudusAppliedAmount(amount,currency){
  if(!validAmount(amount)||!validCurrency(currency))return 'Monto no verificable';
  const [whole,dec]=amount.replace(/^-/,'').split('.');
  const fraction=dec?.replace(/0+$/,'');
  return currency+' '+(amount.startsWith('-')?'−':'')+BigInt(whole).toLocaleString('es-CL')+(fraction?','+fraction:'');
}

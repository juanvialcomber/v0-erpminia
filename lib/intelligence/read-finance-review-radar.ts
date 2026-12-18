import 'server-only';

import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {currencyCandidate,LAUDUS_CURRENCY_FIELDS,readCurrencyConfirmations,type CurrencyRow} from '@/lib/finance/laudus-currency-review';
import {FINANCE_CURRENCY_REVIEW_HREF,buildFinanceReviewRadar,financeCurrencyCaseHref,financeRadarHref,renderFinanceReviewRadar,verifyFinanceRadarLink,type FinanceRadar} from './finance-review-radar.mjs';

const MAX_ROWS=3000;
const PAGE=500;
const view='laudus_purchase_invoice_payment_status_service_v1';

export async function readFinanceReviewRadar(context:OrganizationSuccessContext) {
  const {supabase:db,organizationId:org}=context;
  const day=currentChileDate();
  let radar:FinanceRadar={state:'unavailable'};
  const scoped=()=>db.from(view)
    .select(LAUDUS_CURRENCY_FIELDS,{count:'exact'})
    .eq('organization_id',org).in('payment_status',['unpaid','partially_paid']).gt('outstanding_amount',0)
    .order('purchase_invoice_external_id');
  try {
    const [first,sync]=await Promise.allSettled([
      scoped().range(0,PAGE-1),
      db.schema('integration').from('laudus_purchase_invoices').select('synced_at')
        .eq('organization_id',org).not('synced_at','is',null)
        .order('synced_at',{ascending:false}).limit(1).maybeSingle(),
    ]);
    if (first.status==='fulfilled'&&!first.value.error&&Array.isArray(first.value.data)
      && first.value.count!==null&&first.value.count>=0&&first.value.count<=MAX_ROWS) {
      const expected=first.value.count;
      if (first.value.data.length===Math.min(PAGE,expected)) {
        const offsets=Array.from({length:Math.max(0,Math.ceil(expected/PAGE)-1)},(_,i)=>(i+1)*PAGE);
        const rest=await Promise.all(offsets.map(from=>scoped().range(from,from+PAGE-1)));
        if (rest.every((result,i)=>!result.error&&result.count===expected&&result.data?.length===Math.min(PAGE,expected-offsets[i]))) {
          const observed=[...first.value.data,...rest.flatMap(page=>page.data??[])] as CurrencyRow[];
          const stamp=sync.status==='fulfilled'&&!sync.value.error?sync.value.data?.synced_at:null;
          const baseline=buildFinanceReviewRadar(day,observed,expected,stamp);
          radar=baseline;
          if(baseline.state==='available'&&baseline.unknownCurrencyCount){
            try{
              let count=0;
              const confirmations=await readCurrencyConfirmations(db,org,observed);
              const rows=observed.map(row=>{
                const candidate=currencyCandidate(row);
                if(!candidate||!confirmations.has(candidate.key))return row;
                count++;
                return {...row,currency:'CLP',verifiedClp:true};
              });
              radar=buildFinanceReviewRadar(day,rows,expected,stamp,count);
            }catch{radar={...baseline,confirmationsUnavailable:true};}
          }
        }
      }
    }
  }catch{
    // Never convert incomplete source coverage into observed exposure.
  }
  const refs=radar.state==='available'?[
    ...radar.currencyCases.map(row=>verifyFinanceRadarLink({source:'motil_finance_currency_case',href:financeCurrencyCaseHref(row.id)})),
    ...radar.review.map(row=>verifyFinanceRadarLink({source:'motil_finance_radar_invoice',href:financeRadarHref(row.id)})),
  ].filter((ref):ref is NonNullable<typeof ref>=>ref!==null):[];
  const queue=radar.state==='available'&&(radar.unknownCurrencyCount||radar.confirmedClpCount)
    ?verifyFinanceRadarLink({source:'motil_finance_currency_queue',href:FINANCE_CURRENCY_REVIEW_HREF}):null;
  if(queue)refs.unshift(queue);
  return {answer:renderFinanceReviewRadar(radar),evidenceRefs:refs,model:null,
    sources:radar.state==='available'?['Laudus · saldos observados']:[],
    toolsUsed:radar.state==='available'?[{name:'read_finance_review_radar',mode:'read' as const}]:[],
  };
}

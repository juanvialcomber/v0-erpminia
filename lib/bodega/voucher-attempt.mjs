// One synchronous command per UI. An ambiguous response retains its exact request
// and payload until the server confirms the same operation. Never invent a new
// idempotency key for an uncertain previous write.
export function createVoucherAttemptGuard(makeId) {
 let attempt=null, busy=false;
 return {
  begin(action,payload) {
   if(busy)return {ok:false,reason:'busy'};
   const fingerprint=JSON.stringify({action,payload});
   if(attempt&&attempt.fingerprint!==fingerprint)return {ok:false,reason:'uncertain'};
   if(!attempt)attempt={fingerprint,requestId:makeId(),action,payload:JSON.parse(JSON.stringify(payload)),uncertain:false};
   busy=true;
   return {ok:true,attempt};
  },
  finish(outcome) {
   if(!busy||!attempt)return;
   if(outcome==='committed'||(outcome==='rejected'&&!attempt.uncertain))attempt=null;
   else attempt={...attempt,uncertain:true};
   busy=false;
  },
  pending(){return !busy&&attempt?.uncertain?attempt:null;},
 };
}
export function voucherAttemptOutcome(response,payload,attempt){
 if(!response||!payload||typeof payload!=='object')return 'uncertain';
 if(response.ok&&payload.outcome==='committed'&&payload.requestId===attempt.requestId&&
    typeof payload.voucher?.id==='string'&&(attempt.action==='create'||payload.voucher.id===attempt.payload.voucherId))
   return 'committed';
 if(!response.ok&&[400,401,403,409].includes(response.status)&&payload.outcome==='rejected'&&
    typeof payload.error==='string'&&payload.error.trim())return 'rejected';
 return 'uncertain';
}

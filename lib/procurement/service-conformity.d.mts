export type ServiceOutcome='accepted'|'partial'|'observed';
export const SERVICE_CONFORMITY_PATH:string;
export const SERVICE_CONFORMITY_API:string;
export const SERVICE_ACTA_BUCKET:string;
export const SERVICE_ACTA_MAX:number;
export const SERVICE_OUTCOME_LABELS:Record<ServiceOutcome,string>;
export function serviceEnrollment(value:unknown):{orderNumber:string}|null;
export function serviceConformityInput(form:FormData,today:string):{orderId:string;requestId:string;previousId:string|null;reviewedOn:string;outcome:ServiceOutcome;detail:string;contractual:boolean}|null;
export function serviceHandoff(outcome:ServiceOutcome|null,contractual:boolean,receiver:string):{label:string;owner:string;detail:string};
export type ServiceConformityData={
  available:boolean;canEnroll:boolean;canRecord:boolean;
  pilot:null|{orderId:string;orderNumber:string;receiverName:string;open:boolean;issuedOn:string|null;
    action:{label:string;owner:string;detail:string};
    latest:null|{id:string;outcome:ServiceOutcome;reviewedOn:string;detail:string;contractual:boolean;recordedAt:string}};
};

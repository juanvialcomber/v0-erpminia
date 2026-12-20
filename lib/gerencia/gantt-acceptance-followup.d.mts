export type AcceptanceState='changes'|'missing'|'pending'|'accepted'|'unavailable';
export const acceptanceStates:readonly AcceptanceState[];
export function buildAcceptanceFollowup<
  U extends {key:string;endsOn:string},
  R extends {unit_key:string;decision:string;evidence_reference:string|null}
>(units:readonly U[],latest:readonly R[]|null,day?:string|null,unavailableUnitKeys?:readonly string[]):{
  rows:{unit:U;review:R|null;state:AcceptanceState;due:string|null;pastPlanEnd:boolean}[];
  counts:Record<AcceptanceState,number>;
  day:string|null;
  pastPlanEnd:number|null;
};

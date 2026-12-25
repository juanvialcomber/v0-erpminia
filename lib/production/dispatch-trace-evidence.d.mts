export function dispatchOperationalDate(value: unknown): string | null;
export function dispatchTraceEvidence(shipment: Record<string, unknown>): {
  date:string|null; lot:string|null; plate:string|null; destination:string|null; reportedTons:number|null;
  sourceReference:string|null; hasVerifiedGuide:false; hasVerifiedWeighTicket:false;
};

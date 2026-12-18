export type LegalProjectContractPreview={
 total:number;truncated:boolean;unverified:number;rows:{id:string;number:string|null;title:string|null;status:string|null;endDate:string|null;reference:string|null;hasFile:boolean}[];
};
export const LEGAL_PROJECT_LINK_LIMIT:number;
export function legalProjectContractPreview(links:{contract_id:unknown;source_reference:unknown}[],total:number,contracts:{
 id:unknown;contract_number:unknown;title:unknown;status:unknown;end_date:unknown;file_url:unknown;
}[]):LegalProjectContractPreview;

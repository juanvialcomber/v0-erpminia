import {sharedProjectId} from './project-review-links.mjs';
export const LEGAL_PROJECT_LINK_LIMIT=30;
const safeLabel=(value,size)=>typeof value==='string'?value.trim().slice(0,size)||null:null;
const dateOnly=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value:null;

export function legalProjectContractPreview(links,total,contracts){
  if(!Number.isSafeInteger(total)||total<0||links.length!==Math.min(total,LEGAL_PROJECT_LINK_LIMIT))throw new Error('Cobertura no verificable');
  const byId=new Map();
  for(const c of contracts){
    const id=sharedProjectId(c.id);
    if(id)byId.set(id,byId.has(id)?null:c);
  }
  const rows=links.flatMap(link=>{
    const id=sharedProjectId(link.contract_id),contract=id?byId.get(id):null;
    if(!contract)return [];
    return [{
      id,
      number:safeLabel(contract.contract_number,100),title:safeLabel(contract.title,240),
      status:safeLabel(contract.status,60),endDate:dateOnly(contract.end_date),
      reference:safeLabel(link.source_reference,400),hasFile:Boolean(safeLabel(contract.file_url,20)),
    }];
  });
  return {total,truncated:total>links.length,unverified:links.length-rows.length,rows};
}

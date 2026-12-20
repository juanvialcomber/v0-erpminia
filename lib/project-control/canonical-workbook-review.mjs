import { RPR_CASE_CODE, RPR_DOSSIER_LINK } from '../legal/rpr-contract-dossier.mjs';

export const CONTRACT_WORKBOOK_SHA='22855476f030378744c1291cd0000d803f162db624c8c8f10e2aa3d5b6522de9';
const CASES=new Set(['RPR_F55','PETRA_IO06','PMA_EP04']);
const label=(value,size)=>typeof value==='string'?value.trim().slice(0,size):'';
export function projectWorkbookCases(profile,area){
  if(!['finance','legal','engineering'].includes(area)||profile?.source_sha256!==CONTRACT_WORKBOOK_SHA||
     profile.mode!=='canonical_source_under_review'||profile.publishable!==false||!Array.isArray(profile.review_cases))return null;
  const seen=new Set();
  const cases=[];
  for(const entry of profile.review_cases){
    if(!entry||!CASES.has(entry.code)||!Array.isArray(entry.owners)||!entry.owners.includes(area)||seen.has(entry.code))continue;
    seen.add(entry.code);
    const item={code:entry.code,label:label(entry.label,120),sheet:label(entry.sheet,95),reference:label(entry.reference,100),finding:label(entry.finding,420)};
    if(!item.label||!item.sheet||!item.reference||!item.finding)continue;
    cases.push({...item,
      href:entry.code===RPR_CASE_CODE
        ? area==='finance'?'/dashboard/finanzas/compras?facturaId=49312#consulta-laudus':area==='legal'?RPR_DOSSIER_LINK:null
        : null,
    });
  }
  return cases;
}

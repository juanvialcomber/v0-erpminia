import {sharedProjectHref,sharedProjectId} from './project-review-links.mjs';

export const LEGAL_CONTRACT_CONTROL_PATH='/dashboard/legal/control-contractual';
export const LEGAL_CONTRACT_CONTROL_API='/api/legal/contract-control';
export const legalBudgetYear=value=>{
  const normalized=typeof value==='number'?String(value):value;
  return typeof normalized==='string'&&/^\d{4}$/.test(normalized)&&Number(normalized)>=2027&&Number(normalized)<=2100?Number(normalized):null;
};

export function readLegalContractFocus(params){
  const contracts=params.getAll('contrato'),projects=params.getAll('proyecto'),years=params.getAll('anio');
  if(!contracts.length&&!projects.length&&!years.length)return {kind:'portfolio'};
  const contractId=contracts.length===1?sharedProjectId(contracts[0]):null;
  const projectId=projects.length===1?sharedProjectId(projects[0]):null;
  const year=years.length===1?legalBudgetYear(years[0]):null;
  if(!contractId||projects.length>1||years.length>1||(projects.length>0&&!projectId)||
    (years.length>0&&(!projectId||!year)))return {kind:'invalid'};
  return {kind:'contract',contractId,projectId,year};
}

function focusQuery(contractId,projectId,year){
  const params=new URLSearchParams({contrato:contractId});
  if(projectId)params.set('proyecto',projectId);
  if(projectId&&year)params.set('anio',String(year));
  return params.toString();
}

export function legalProjectContractHref(contract,project,budgetYear){
  const id=sharedProjectId(contract),projectId=sharedProjectId(project),year=legalBudgetYear(budgetYear);
  return id&&projectId&&year?LEGAL_CONTRACT_CONTROL_PATH+'?'+focusQuery(id,projectId,year):null;
}

export function legalContractControlApi(focus){
  if(focus.kind==='invalid')return null;
  if(focus.kind==='portfolio')return LEGAL_CONTRACT_CONTROL_API;
  return LEGAL_CONTRACT_CONTROL_API+'?'+focusQuery(focus.contractId,focus.projectId,focus.year);
}

export function legalContractProjectBack(focus){
  if(focus.kind!=='contract'||!focus.projectId)return null;
  return legalProjectYearHref(focus.projectId,focus.year);
}

export function legalProjectYearHref(project,value){
  const base=sharedProjectHref('legal',project),year=legalBudgetYear(value);
  return base&&year?base.replace('#cartera-compartida','&year='+year+'#cartera-compartida'):base;
}

export function exactLegalContractRows(rows,focus){
  if(!Array.isArray(rows)||focus.kind==='invalid')return null;
  if(focus.kind==='portfolio')return rows;
  return rows.length===1&&sharedProjectId(rows[0]?.id)===focus.contractId?rows:null;
}

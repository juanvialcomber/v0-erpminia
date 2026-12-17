import 'server-only';
import {getModuleAccessLevel,isAdminRole} from '@/lib/api/module-access';
import {exceptionRuleForReference} from './operational-exceptions.mjs';

export async function canAccessException(userId:string,role:string|null|undefined,reference:string,write=false){
  const rule=exceptionRuleForReference(reference);
  if(!rule)return false;
  if(isAdminRole(role))return true;
  if(rule[1]==='rrhh')return role==='manager';
  if(!rule[4])return false;
  const level=await getModuleAccessLevel(userId,role,rule[4]);
  return level==='ED'||(!write&&level==='LEC');
}

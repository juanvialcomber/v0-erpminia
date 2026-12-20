import type {GeneralManagementAccess} from './general-management.mjs';
export type ManagementPermission = 'admin'|'edit'|'read'|'mixed'|'unavailable';
export type ManagementProfile = {mode:'general_manager'|'admin_review';fullName:string|null;cargo:string|null;available:number;rows:Array<{key:string;label:string;description:string;permission:ManagementPermission;href:string|null}>};
export const MANAGEMENT_PROFILE_HREF:string;
export const MANAGEMENT_AGENDA_HREF:string;
export function managementNavigation(access:GeneralManagementAccess,pathname:string):{mode:'general_manager'|'admin_review';overviewActive:boolean;profileActive:boolean}|null;
export function managementProfile(access:GeneralManagementAccess&{fullName?:string|null;getLevel:(module:string)=>string}):ManagementProfile|null;

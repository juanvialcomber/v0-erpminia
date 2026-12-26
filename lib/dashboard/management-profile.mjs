import { GENERAL_MANAGEMENT_HREF, generalManagementAreaLinks, generalManagementMode } from './general-management.mjs';

export const MANAGEMENT_PROFILE_HREF = GENERAL_MANAGEMENT_HREF + '/perfil';
export const MANAGEMENT_AGENDA_HREF = GENERAL_MANAGEMENT_HREF + '#gerencia-intervencion';

export function managementNavigation(access, pathname) {
  const mode = generalManagementMode(access);
  if (!mode) return null;
  return {
    mode,
    overviewActive: pathname === GENERAL_MANAGEMENT_HREF || (mode === 'general_manager' && pathname === '/dashboard'),
    profileActive: pathname === MANAGEMENT_PROFILE_HREF,
  };
}

const scope = {
  finance: ['fin_finanzas'],
  procurement: ['fin_compras'],
  warehouse: ['bodega_inventario'],
  maintenance: ['mant_operaciones','mant_gerencial'],
  mining: ['prod_operaciones'],
  chemistry: ['prod_quimica'],
  environment: ['sos_medio_ambiente'],
};

export function managementProfile(access) {
  const mode = generalManagementMode(access);
  if (!mode || typeof access.getLevel !== 'function') return null;
  const level = key => access.getLevel(key);
  const canRead = key => ['LEC','ED'].includes(level(key));
  const linked = new Map(generalManagementAreaLinks(canRead).map(module=>[module.key,module]));
  const catalog = generalManagementAreaLinks(()=>true).filter(module=>module.key!=='projects');
  const rows = catalog.map(entry=>{
    const item = linked.get(entry.key);
    const modules = entry.key==='legal'
      ? [canRead('legal_modulo')?'legal_modulo':'legal_eecc']
      : scope[entry.key];
    const levels = modules.map(level).filter(v=>v==='LEC'||v==='ED');
    const permission = !item || levels.length===0 ? 'unavailable'
      : access.isAdmin ? 'admin'
      : levels.includes('ED') && levels.includes('LEC') ? 'mixed'
      : levels.includes('ED') ? 'edit' : 'read';
    return {key:entry.key,label:entry.label,description:item?.detail??entry.detail,
      permission,href:permission==='unavailable'?null:item.href};
  });
  return {
    mode, fullName: typeof access.fullName==='string'&&access.fullName.trim()?access.fullName.trim():null,
    cargo: typeof access.cargoName==='string'&&access.cargoName.trim()?access.cargoName.trim():null,
    available:rows.filter(row=>row.href!==null).length, rows,
  };
}

// Presentation only. Never grants access or replaces server-side permission checks.
export function isWarehouseChief(cargoName) {
  const normalized = String(cargoName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized === 'jefe bodega' || normalized === 'jefe de bodega';
}
export const warehousePrimaryTasks = [
  { href: '/dashboard/bodega/vales', title: 'Vales', description: 'Aprueba solicitudes y entrega materiales con QR.' },
  { href: '/dashboard/bodega/recepciones', title: 'Recepciones', description: 'Registra los materiales que realmente llegan.' },
  { href: '/dashboard/bodega/materiales-mantenimiento', title: 'Materiales de OT', description: 'Revisa faltantes y necesidades de compra.' },
];
export const warehouseInventoryTasks = [
  { href: '/dashboard/bodega/inventario', title: 'Buscar inventario', description: 'Consulta existencias por código o nombre.' },
  { href: '/dashboard/bodega/conteo-motil', title: 'Contar stock', description: 'Verifica cantidades físicas.' },
  { href: '/dashboard/bodega/conciliar', title: 'Conciliar diferencias', description: 'Resuelve los casos que necesitan tu decisión.' },
];

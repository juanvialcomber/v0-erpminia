export type GanttGateState = 'verified' | 'pending' | 'blocked';

export type GanttGate = {
  key: 'data' | 'flow' | 'access' | 'qa' | 'acceptance';
  label: string;
  state: GanttGateState;
  evidence?: string;
};

export type GanttUnit = {
  key: string;
  name: string;
  phase: string;
  startsOn: string;
  endsOn: string;
  reviewedAt: string | null;
  sourceStatus: 'DERIVED' | 'PROVISIONAL' | 'N/D';
  gates: GanttGate[];
  blocker?: string;
  nextDelivery: string;
};

const gates = (
  data: GanttGateState,
  flow: GanttGateState,
  access: GanttGateState,
  qa: GanttGateState,
  acceptance: GanttGateState,
  evidence: Partial<Record<GanttGate['key'], string>> = {},
): GanttGate[] => [
  { key: 'data', label: 'Datos y fuentes', state: data, evidence: evidence.data },
  { key: 'flow', label: 'Flujo operacional', state: flow, evidence: evidence.flow },
  { key: 'access', label: 'Roles y excepciones', state: access, evidence: evidence.access },
  { key: 'qa', label: 'QA y release', state: qa, evidence: evidence.qa },
  { key: 'acceptance', label: 'Aceptación operacional', state: acceptance, evidence: evidence.acceptance },
];

export const ganttUnits: GanttUnit[] = [
  {
    key: 'mantenimiento',
    name: 'Mantenimiento',
    phase: 'Cierre previo',
    startsOn: '2026-11-16',
    endsOn: '2026-11-29',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Supabase MOTIL y conciliación operacional vigente.',
      flow: 'Flujo OT creación → ejecución → cierre → aprobación protegido por regresiones.',
      access: 'Alcance por cargo y supervisión endurecido en PR #384/#386.',
      qa: 'PR #386 y release posterior con CI/build/preview exacto verificados.',
      acceptance: 'Pendiente aceptación final por cargos reales en operación.',
    }),
    blocker: 'Falta aceptación operacional completa por cargos reales.',
    nextDelivery: 'Cerrar smoke por cargo y mantener regresiones de OT.',
  },
  {
    key: 'bodega',
    name: 'Bodega',
    phase: 'Cierre previo',
    startsOn: '2026-11-16',
    endsOn: '2026-11-29',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Migraciones decimales y conciliación de stock incorporadas.',
      flow: 'Recepción, vales QR y materiales de OT cubiertos por releases recientes.',
      access: 'Permisos y vista de Esteban protegidos por cargo.',
      qa: 'QA autenticado y releases #376–#382 verificados.',
      acceptance: 'Piloto de 10–15 materiales y puesta en marcha completa siguen pendientes.',
    }),
    blocker: 'Piloto operacional y conciliación final antes de go-live completo.',
    nextDelivery: 'Ejecutar piloto controlado de materiales asociados a OT.',
  },
  {
    key: 'minas',
    name: 'Minas',
    phase: 'Minas + Compras',
    startsOn: '2026-11-30',
    endsOn: '2026-12-11',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Levantar baseline y definir primer flujo de mayor valor.',
  },
  {
    key: 'compras',
    name: 'Compras',
    phase: 'Minas + Compras',
    startsOn: '2026-11-30',
    endsOn: '2026-12-11',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Base canónica de compras/proveedores y contexto Laudus conectados.',
      flow: 'Seguimiento, cotización y Proveedor 360 activos.',
      access: 'Matriz fin_compras aplicada por cargo.',
      qa: 'PR #387/#388 con tests y build exactos.',
      acceptance: 'Falta muestra operacional completa desde necesidad hasta recepción.',
    }),
    blocker: 'Aceptación end-to-end con compra operacional real.',
    nextDelivery: 'Cerrar necesidad → aprobación → OC → recepción con evidencia.',
  },
  {
    key: 'planta',
    name: 'Planta',
    phase: 'Planta + Finanzas',
    startsOn: '2026-12-14',
    endsOn: '2026-12-25',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Definir baseline de ingreso y control operacional de planta.',
  },
  {
    key: 'finanzas',
    name: 'Finanzas',
    phase: 'Planta + Finanzas',
    startsOn: '2026-12-14',
    endsOn: '2026-12-25',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Fuentes de obligaciones, contratos, compras y conciliación conectadas.',
      flow: 'Pagos y conciliación operativa disponibles.',
      access: 'Acceso Finanzas-Supervisor y controles humanos preservados.',
      qa: 'PR #387/#388 con suite completa y build verde.',
      acceptance: 'Validación formal de Finanzas/Gerencia pendiente.',
    }),
    blocker: 'Validación operacional con Daniel/Gerencia pendiente.',
    nextDelivery: 'Cerrar cola de conciliación y validación de Finanzas.',
  },
  {
    key: 'laboratorio',
    name: 'Laboratorio',
    phase: 'Laboratorio + Geología',
    startsOn: '2026-12-28',
    endsOn: '2027-01-08',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Reconciliar fuentes químicas y definir flujo de laboratorio.',
  },
  {
    key: 'geologia',
    name: 'Geología',
    phase: 'Laboratorio + Geología',
    startsOn: '2026-12-28',
    endsOn: '2027-01-08',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Levantar baseline de decisiones y señales geológicas verificables.',
  },
  {
    key: 'despacho',
    name: 'Despacho',
    phase: 'Despacho + HSE',
    startsOn: '2027-01-11',
    endsOn: '2027-01-22',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Definir trazabilidad camión/lote/peso/humedad/ley.',
  },
  {
    key: 'hse',
    name: 'HSE',
    phase: 'Despacho + HSE',
    startsOn: '2027-01-11',
    endsOn: '2027-01-22',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Fuentes de capacitaciones, EPP e inspecciones conectadas.',
      flow: 'Flujos HSE visibles y simplificados.',
      access: 'Matriz Sostenibilidad/HSE aplicada.',
      qa: 'PR #387/#388 protege navegación y pantallas densas.',
      acceptance: 'Aceptación operacional transversal aún pendiente.',
    }),
    blocker: 'Falta aceptación integral por responsables HSE.',
    nextDelivery: 'Cerrar trazabilidad de capacitación/EPP y revisión por cargo.',
  },
  {
    key: 'rrhh',
    name: 'RRHH',
    phase: 'RRHH + Legal',
    startsOn: '2027-01-25',
    endsOn: '2027-02-05',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Personas y vínculos de acceso disponibles.',
      flow: 'Búsqueda y casos abiertos visibles.',
      access: 'Gerencia/admin y estados sin acceso protegidos.',
      qa: 'Regresiones de N/D y simplificación en #387.',
      acceptance: 'Validación operacional de RRHH pendiente.',
    }),
    blocker: 'Falta validación de usuarios responsables.',
    nextDelivery: 'Cerrar Ficha laboral 360 y workflow de competencias.',
  },
  {
    key: 'legal',
    name: 'Legal',
    phase: 'RRHH + Legal',
    startsOn: '2027-01-25',
    endsOn: '2027-02-05',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','verified','verified','verified','pending',{
      data: 'Contratos, avances y evidencia documental conectados.',
      flow: 'Avances/pagos y control contractual disponibles.',
      access: 'Roles admin/manager preservados.',
      qa: 'PR #387/#388 con regresiones y build verde.',
      acceptance: 'Revisión formal de Legal pendiente.',
    }),
    blocker: 'Validación por responsable Legal pendiente.',
    nextDelivery: 'Cerrar excepciones contrato–OC–factura–pago.',
  },
  {
    key: 'ingenieria',
    name: 'Ingeniería y Proyectos',
    phase: 'Transversal',
    startsOn: '2026-11-30',
    endsOn: '2027-02-19',
    reviewedAt: null,
    sourceStatus: 'N/D',
    gates: gates('pending','pending','pending','pending','pending'),
    nextDelivery: 'Evaluar cartera, presupuesto, programación y solicitudes con baseline verificable.',
  },
  {
    key: 'gerencia',
    name: 'Gerencia',
    phase: 'Gerencia y cierre',
    startsOn: '2027-02-08',
    endsOn: '2027-02-19',
    reviewedAt: '2026-11-29T13:30:00-03:00',
    sourceStatus: 'PROVISIONAL',
    gates: gates('verified','pending','verified','verified','pending',{
      data: 'Dashboard, Valor y fuentes ejecutivas existentes.',
      access: 'Acceso restringido a admin/manager.',
      qa: 'Shell ejecutivo y releases actuales pasan CI/build.',
      acceptance: 'Control de Avance del Gantt todavía en implementación.',
    }),
    blocker: 'Falta consolidar control ejecutivo y aceptación final.',
    nextDelivery: 'Publicar Control de Avance del Gantt y conectar actualización diaria.',
  },
];

export function unitProgress(unit: GanttUnit): number | null {
  if (!unit.reviewedAt) return null;
  return unit.gates.filter((gate) => gate.state === 'verified').length * 20;
}

export function overallProgress(units: GanttUnit[] = ganttUnits): number | null {
  const reviewed = units.map((unit) => unitProgress(unit)).filter((value): value is number => value != null);
  if (!reviewed.length) return null;
  return Math.round(reviewed.reduce((sum, value) => sum + value, 0) / reviewed.length);
}

export function currentPhase(now = new Date()): string {
  const iso = now.toISOString().slice(0, 10);
  const active = ganttUnits.find((unit) => unit.phase !== 'Transversal' && unit.startsOn <= iso && unit.endsOn >= iso);
  return active?.phase ?? 'Fuera del rango planificado';
}

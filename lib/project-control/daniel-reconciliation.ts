import { createHash } from 'node:crypto';
import { inspectInvestmentAccumulation } from './daniel-investment-accumulation.mjs';

/** Read-only source reconciliation. Suggestions do not allocate budgets or promote projects. */
export const INVESTMENT_SHEET = 'INVERSIONES DEL MES';
export const FIRST_INVESTMENT_ROW = 45;
export const LAST_INVESTMENT_ROW = 63;
export const EXPECTED_INVESTMENT_ROWS = LAST_INVESTMENT_ROW - FIRST_INVESTMENT_ROW + 1;

export type CostCenter = {
  id: string;
  cost_center_code: string;
  name: string;
  center_type: string | null;
  is_active: boolean;
  validation_status: string | null;
};

export type PortfolioProject = {
  id: string;
  project_name: string;
  requesting_area: string;
  contract_count: number;
};

export type InvestmentRow = {
  source_row: number;
  source_values: { cells?: Record<string, { value?: unknown; formula?: unknown; cached?: unknown }> };
};

type CandidateBasis = 'correspondencia nominal' | 'alcance a revisar';
export type CenterRule = { labelHash: string; code: string; centerHash: string; basis: CandidateBasis; reason: string };
// Fingerprints of audited labels (not credentials); display names are read from tenant data.
const centerRules: CenterRule[] = [
  {labelHash:'7cc9b7330aa3e6229c3017b7639cfa33d1d9b1452d83d6cd9339d503d9dc1c99',code:'7-2',centerHash:'7cc9b7330aa3e6229c3017b7639cfa33d1d9b1452d83d6cd9339d503d9dc1c99',basis:'correspondencia nominal',reason:'Denominación compatible; confirmar alcance y titularidad.'},
  {labelHash:'0a2d70c1dce9b55154ed7f4fba41550333347fdc6ee547b255fb63e9a9b3f9b8',code:'4-21-1',centerHash:'8cb24c7d8c361794b8fc69a6a7cb44f3cf07d912fc5a709c3adeece9c81832a1',basis:'correspondencia nominal',reason:'Denominación compatible; confirmar alcance y titularidad.'},
  {labelHash:'853e95ad12e5e82e240a494298b2ac4ad8ce5af300ba2a78064baea1df78cf0d',code:'7-10',centerHash:'09fced35f66b2bd2fa78ba40f5be4ab82a3826b1520592d4784d60d6926b6a85',basis:'correspondencia nominal',reason:'Denominación compatible; confirmar alcance y titularidad.'},
  {labelHash:'54d742c23157a26d07b25a25d24b1565f44beb420630aa688f7b7b54578dcad1',code:'7-11',centerHash:'575e0b891939a4ec3f3a4c65a82c60ee93dfc24aff9b747a79eb2696a373685c',basis:'correspondencia nominal',reason:'Denominación compatible; confirmar alcance y titularidad.'},
  {labelHash:'02b7a5dc78c03fa314c7908736e0f368519692a924677fc636773bb0afbadcb7',code:'7-4',centerHash:'e595c3dfd7071be0c1c947bba6c4b241c18a6376b73b0a12ea6128dfcf0b1970',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
  {labelHash:'e3b6052e77c137ea87d9d457c7219b5aa57fdb75379c85a590ab53899ea1ba6c',code:'7-3',centerHash:'d95721bd921bb2a8b9c71e4e7b0311e6ac52c8ba5d3d9b3c27cf0fcff0e0e09c',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
  {labelHash:'f084f789295d2f675c6fbd933f718ab7e512b32a734d85a559d6990fd4b60c77',code:'7-7',centerHash:'1f77e91aa953772035e38084bb851499fc072c06721df3c5f5e0fe722869ee8f',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
  {labelHash:'238374e48187ed75baef1ee125c2845b43690cbada42dbe96f1918ebb39547e3',code:'7-5',centerHash:'9935151af5ebbaaac81e1ab4b4e730d3f0970d4fee5cca48c4907697b69ef5c4',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
  {labelHash:'730ae9fc3e7c3863941d0632faf91d5137a26b0f483f937778b3ea173e8e14dc',code:'7-6',centerHash:'418693f9173327e3162961a5d4fd3f71d993d96e1d6cf85d88f7f600d1baae55',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
  {labelHash:'e7313472c216026d97c3123d05a47d71f252380aef722fd5a16c175607c8673b',code:'7-1',centerHash:'734e5d247f145d8efa8b779b635f4b0ba22b96db7775b8e2118ddbf0384ba2b2',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
  {labelHash:'b96e89eb80ca0fe24242ea7f120ff550936553f2d88eecd8b7ab6aa0e91c8ce3',code:'7-15-5',centerHash:'742609eab42d0b09db8ef03c5560b0028ec58127154c721b20c19310f930d17a',basis:'alcance a revisar',reason:'Referencia contextual; validar obra, ubicación y alcance antes de vincular.'},
];

function normalize(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
export function normalizedLabelHash(value: string) {
  return createHash('sha256').update(normalize(value)).digest('hex');
}
export function eligibleCenters(centers: CostCenter[]) {
  return centers.filter(center => center.is_active === true && center.validation_status === 'valid');
}
function projectTitle(value: string) {
  return normalize(value.replace(/^\s*(?:IO|EP)-\d+\s*[·–-]\s*/i, '').replace(/\s*\((?:Pago Directo|Vía Leasing BCI)\)\s*$/i, ''));
}
export function reconcileInvestmentRows(rows: InvestmentRow[], projects: PortfolioProject[], centers: CostCenter[], rules: readonly CenterRule[] = centerRules) {
  const centersByCode = new Map<string, CostCenter[]>();
  for (const center of eligibleCenters(centers)) {
    const group = centersByCode.get(center.cost_center_code) ?? [];
    group.push(center);
    centersByCode.set(center.cost_center_code, group);
  }
  const result = [];
  // Each expected cell appears in the response, including missing/duplicate cells.
  for (let row = FIRST_INVESTMENT_ROW; row <= LAST_INVESTMENT_ROW; row++) {
    const source = rows.filter(item => item.source_row === row);
    const cells = source.length === 1 ? source[0].source_values?.cells : undefined;
    const cell = cells?.['A' + row];
    const label = cell && !cell.formula && typeof cell.value === 'string' && cell.value.trim() ? cell.value.trim() : null;
    const key = label ? normalize(label) : '';
    const rule = label && key ? rules.find(item => item.labelHash === normalizedLabelHash(label)) : undefined;
    const candidates = rule ? centersByCode.get(rule.code) ?? [] : [];
    // Never nominate a duplicate/invalid center code. No inferred payment or allocation.
    const center = candidates.length === 1 && rule && normalizedLabelHash(candidates[0].name) === rule.centerHash ? {
      id: candidates[0].id, code: candidates[0].cost_center_code, name: candidates[0].name, basis: rule.basis, reason: rule.reason,
    } : null;
    const matchingProjects = key ? projects.filter(project => projectTitle(project.project_name) === key) : [];
    result.push({
      row, cell: 'A' + row, label,
      accumulation: inspectInvestmentAccumulation(row, cells?.['B' + row], Boolean(label)),
      evidence: label ? 'reported' as const : 'missing_or_ambiguous' as const,
      center,
      projectCandidates: matchingProjects.map(project => ({id:project.id, name:project.project_name, contractCount:project.contract_count})),
    });
  }
  return result;
}
export type ReconciliationRow = ReturnType<typeof reconcileInvestmentRows>[number];
export type ReviewSource = { filename: string; kind: string; state: string; cutoff: string | null };
export type ContractEvidence = { projectId: string; contractId: string; contractNumber: string | null; title: string | null; reference: string | null };
export type ReconciliationData = {
  source: { filename: string; sheet: string; status: 'available' | 'missing' | 'partial' };
  rows: ReconciliationRow[];
  projects: PortfolioProject[];
  centers: Pick<CostCenter,'id'|'cost_center_code'|'name'>[];
  portfolioComplete: boolean;
  contractEvidence: ContractEvidence[];
  contractEvidenceComplete: boolean;
  sources: ReviewSource[];
  budget: { approvedVersion: number | null; registeredSources: ReviewSource[] };
};

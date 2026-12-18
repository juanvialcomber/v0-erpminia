const hasFile = (document) => Boolean(document.file_name && document.file_path);

export function firstReviewDocuments(folder) {
  if (!['pendiente', 'en_revision_l1'].includes(folder.status)) return [];
  return (folder.carpeta_documentos ?? []).filter((document) => hasFile(document) && !document.l1_status);
}

export function summarizeEeccReview(folders, period) {
  let awaitingFiles = 0;
  let firstReview = 0;
  let secondReview = 0;
  let approved = 0;
  let rejected = 0;
  for (const folder of folders) {
    const documents = folder.carpeta_documentos ?? [];
    firstReview += firstReviewDocuments(folder).length;
    if ((!period || folder.compliance_period === period) && folder.status === 'pendiente' && !documents.some(hasFile)) awaitingFiles++;
    if (folder.status === 'en_revision_l2') secondReview++;
    if (folder.status === 'aprobado') approved++;
    if (folder.status === 'rechazado') rejected++;
  }
  return { total: folders.length, awaitingFiles, firstReview, secondReview, approved, rejected };
}

const normalizeName = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const normalizeRut = (value) => String(value ?? '').replace(/[^0-9k]/gi, '').toUpperCase();

export function matchesEeccQueueFilters(folder, { query = '', period = null, unassignedOnly = false } = {}) {
  if (unassignedOnly && folder.compliance_period) return false;
  if (period && folder.compliance_period?.slice(0, 10) !== period.slice(0, 10)) return false;
  const search = query.trim();
  if (!search) return true;
  if (/^[0-9.\s-]+k?$/i.test(search) && /[0-9]/.test(search)) {
    return normalizeRut(folder.empresa_rut).includes(normalizeRut(search));
  }
  const name = normalizeName(folder.empresa_nombre);
  return normalizeName(search).split(/\s+/).every((part) => name.includes(part));
}

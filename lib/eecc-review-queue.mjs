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

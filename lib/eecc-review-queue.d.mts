interface ReviewDocument {
  file_name?: string | null;
  file_path?: string | null;
  l1_status?: string | null;
}

interface ReviewFolder<T extends ReviewDocument> {
  status: string;
  compliance_period?: string | null;
  carpeta_documentos?: readonly T[] | null;
}

export function firstReviewDocuments<T extends ReviewDocument>(folder: ReviewFolder<T>): T[];
export function summarizeEeccReview(folders: readonly ReviewFolder<ReviewDocument>[], period?: string | null): {
  total: number; awaitingFiles: number; firstReview: number; secondReview: number; approved: number; rejected: number;
};

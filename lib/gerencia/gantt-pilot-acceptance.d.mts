export type PilotArea = 'bodega' | 'compras' | 'finanzas';
export type PilotOpeningSummary = { state: 'available'; count: number } | { state: 'unavailable'; count: null };
type OpeningEvidence = { canonical_product_id?: string | null; count_id?: string | null };
export const pilotAcceptanceGuides: Record<PilotArea, { stage: string; action: string; evidence: string; href: string; link: string }>;
export function summarizeCentralPilotOpenings(positions: OpeningEvidence[] | null, openings: OpeningEvidence[] | null): PilotOpeningSummary;
export function areaAcceptanceCapability(unit: string, enabled: readonly string[] | null, reviewable: readonly string[]): 'unknown' | 'not_enabled' | 'can_review' | 'read_only';

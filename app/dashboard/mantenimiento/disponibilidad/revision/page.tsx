import type { Metadata } from 'next';
import { AvailabilityReviewWorklist } from '@/components/maintenance/availability-review-worklist';

export const metadata: Metadata = { title: 'Revisión de disponibilidad' };

export default async function AvailabilityReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ corte?: string | string[] }>;
}) {
  const { corte } = await searchParams;
  return <AvailabilityReviewWorklist initialCutoff={typeof corte === 'string' ? corte : ''} />;
}

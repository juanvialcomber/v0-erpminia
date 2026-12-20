import { Suspense } from 'react';
import { ContractDeadlinesReview } from '@/components/dashboard/contract-deadlines-review';
import { StatePanel } from '@/components/ui/state-panel';

export default function LegalContractDeadlinesPage() {
  return <Suspense fallback={<StatePanel tone="loading" title="Consultando casos contractuales"/>}><ContractDeadlinesReview/></Suspense>;
}

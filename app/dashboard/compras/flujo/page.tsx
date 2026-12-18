import { Com02ReceiptReview } from '@/components/procurement/com02-receipt-review';
import { LinkedPurchaseReceipt } from '@/components/procurement/order-receipt-evidence';
import { AwardEvidencePanel } from '@/components/procurement/award-evidence-panel';
import { AwardOutcomeLearning } from '@/components/procurement/award-outcome-learning';
import { OpenSupplyNeeds } from '@/components/procurement/open-supply-needs';
import { ProgressiveProcurementWorkflow } from '@/components/procurement/progressive-procurement-workflow';
import { ProcurementEvidenceChain } from '@/components/procurement/procurement-evidence-chain';

export default function ProcurementWorkflowPage() {
  return <div id="solicitudes-operativas" className="scroll-mt-20 space-y-6"><LinkedPurchaseReceipt /><OpenSupplyNeeds /><ProgressiveProcurementWorkflow /><ProcurementEvidenceChain /><Com02ReceiptReview /><AwardEvidencePanel /><AwardOutcomeLearning /></div>;
}

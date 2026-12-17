import { getDictionaryForRequest } from '@/lib/i18n/server';
import { ActionsInbox } from '@/components/actions/actions-inbox';
import { MotilCommitments } from '@/components/actions/motil-commitments';

export default async function AccionesPage({searchParams}:{searchParams:Promise<{ganttCommitment?:string|string[]}>}) {
  const {ganttCommitment}=await searchParams;
  const commitmentId=typeof ganttCommitment==='string'?ganttCommitment:ganttCommitment===undefined?undefined:'';
  const { locale, dictionary } = await getDictionaryForRequest();
  return <div className="space-y-6"><MotilCommitments commitmentId={commitmentId} /><ActionsInbox locale={locale} dictionary={dictionary} /></div>;
}

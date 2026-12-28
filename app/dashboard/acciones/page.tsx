import { getDictionaryForRequest } from '@/lib/i18n/server';
import { ActionsInbox } from '@/components/actions/actions-inbox';
import { MotilCommitments } from '@/components/actions/motil-commitments';

export default async function AccionesPage({searchParams}:{searchParams:Promise<{ganttCommitment?:string|string[];compromiso?:string|string[];scope?:string|string[]}>}) {
  const {ganttCommitment,compromiso,scope}=await searchParams;
  const personal=compromiso!==undefined||scope==='mine';
  const personalId=typeof compromiso==='string'?compromiso:compromiso===undefined?undefined:'';
  const commitmentId=typeof ganttCommitment==='string'?ganttCommitment:ganttCommitment===undefined?undefined:'';
  const { locale, dictionary } = await getDictionaryForRequest();
  return <div className="space-y-6">{personal?<MotilCommitments personalOnly personalCommitmentId={personalId}/>:<MotilCommitments commitmentId={commitmentId} />}<ActionsInbox locale={locale} dictionary={dictionary} /></div>;
}

import {Com02CaseWorkspace} from '@/components/operations/com02-case-workspace';
import {com02CaseReferences} from '@/lib/procurement/com02-case-reference.mjs';

export default async function Com02PilotPage({searchParams}:{
  searchParams:Promise<{folio?:string|string[];oc?:string|string[]}>;
}) {
  const {folio,oc}=await searchParams;
  const initial=com02CaseReferences(folio,oc);
  return <Com02CaseWorkspace key={JSON.stringify(initial)} initial={initial}
    invalidReference={(folio!==undefined&&!initial.folio)||(oc!==undefined&&!initial.oc)}/>;
}

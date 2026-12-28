import {ProjectEvidenceWorkspace} from '@/components/project-control/project-evidence-workspace';
import {projectChileDate,projectEvidenceQuery} from '@/lib/project-control/progress-evidence.mjs';

export default async function ProjectEvidencePage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const initial=projectEvidenceQuery(await searchParams,projectChileDate());
  return <ProjectEvidenceWorkspace key={`${initial.cut??'today'}:${initial.filter}`} initial={initial}/>;
}

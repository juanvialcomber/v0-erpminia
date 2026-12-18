import {OsHandoffWorkspace} from '@/components/operations/os-handoff-workspace';
import {handoffPilotKey} from '@/lib/gerencia/os-handoff-view.mjs';

export default async function HandoffsPage({searchParams}:{searchParams:Promise<{caso?:string|string[]}>}) {
  const {caso}=await searchParams;
  const initial=handoffPilotKey(typeof caso==='string'?[caso]:caso);
  return <OsHandoffWorkspace initial={initial} key={initial??'default'}/>;
}

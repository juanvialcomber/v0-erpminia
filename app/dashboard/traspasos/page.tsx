import Link from 'next/link';
import {OsHandoffWorkspace} from '@/components/operations/os-handoff-workspace';
import {handoffPilotKey} from '@/lib/gerencia/os-handoff-view.mjs';

export default async function HandoffsPage({searchParams}:{searchParams:Promise<{caso?:string|string[]}>}) {
  const {caso}=await searchParams;
  const initial=handoffPilotKey(typeof caso==='string'?[caso]:caso);
  return <div className="space-y-4">
    <Link href="/dashboard/traspasos/conformidad" className="text-sm font-medium text-primary underline underline-offset-4">Conformidad de servicios en MOTIL</Link>
    <OsHandoffWorkspace initial={initial} key={initial??'default'}/>
  </div>;
}

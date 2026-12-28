import Link from 'next/link';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {minasPlantaBounds} from '@/lib/production/minas-planta-period.mjs';
import { MinasPlantaBoard } from '@/components/dashboard/minas-planta-board';

export default async function MinasPlantaPage({searchParams}:{searchParams:Promise<{mes?:string|string[];cobertura?:string|string[]}>}){
  const {mes,cobertura}=await searchParams;
  const initialMonth=typeof mes==='string'&&minasPlantaBounds(mes,currentChileDate())?mes:'';
  return <main className="mx-auto max-w-6xl space-y-4">
    <Link className="inline-flex min-h-11 items-center text-sm font-medium underline" href="/dashboard/gerencia" prefetch={false}>Volver a Gerencia</Link>
    <MinasPlantaBoard workspace initialMonth={initialMonth} focusGaps={cobertura==='1'}/>
  </main>;
}

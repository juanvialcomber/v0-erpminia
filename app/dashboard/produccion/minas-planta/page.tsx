import Link from 'next/link';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {minasPlantaBounds,minasPlantaPinnedCut} from '@/lib/production/minas-planta-period.mjs';
import { MinasPlantaBoard } from '@/components/dashboard/minas-planta-board';

export default async function MinasPlantaPage({searchParams}:{searchParams:Promise<{mes?:string|string[];cobertura?:string|string[];corte?:string|string[]}>}){
  const {mes,cobertura,corte}=await searchParams;
  const initialMonth=typeof mes==='string'&&minasPlantaBounds(mes,currentChileDate())?mes:'';
  const initialCut=minasPlantaPinnedCut(initialMonth,currentChileDate(),corte);
  return <main className="mx-auto max-w-6xl space-y-4">
    <Link className="inline-flex min-h-11 items-center text-sm font-medium underline" href="/dashboard/gerencia" prefetch={false}>Volver a Gerencia</Link>
    {corte!==undefined&&!initialCut?<p role="alert" className="text-sm">El corte solicitado no es válido. <Link href="/dashboard/produccion/minas-planta" className="underline">Consultar el último corte</Link></p>:<MinasPlantaBoard workspace initialMonth={initialMonth} initialCut={initialCut} focusGaps={cobertura==='1'}/>}
  </main>;
}

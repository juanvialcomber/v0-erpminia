import Link from 'next/link';
import { MinasPlantaBoard } from '@/components/dashboard/minas-planta-board';

export default function MinasPlantaPage(){
  return <main className="mx-auto max-w-6xl space-y-4">
    <Link className="inline-flex min-h-11 items-center text-sm font-medium underline" href="/dashboard/gerencia" prefetch={false}>Volver a Gerencia</Link>
    <MinasPlantaBoard workspace/>
  </main>;
}

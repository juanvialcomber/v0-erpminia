'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import useSWR from 'swr';
import { toast } from 'sonner';
import { AlertCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { MobileQrCard } from './mobile-qr-card';

type WorkOrder = {
  id: string;
  work_order_number: string;
  title: string;
  status: string;
  asset_id: string | null;
};
async function fetcher(url: string): Promise<WorkOrder[]> {
  const res=await fetch(url,{credentials:'include'});
  if(!res.ok)throw new Error('No se pudieron cargar tus órdenes.');
  const data=await res.json();
  return Array.isArray(data?.workOrders)?data.workOrders:[];
}

// Legacy QR entry point: select a real OT; all evidence, timing and closure
// now belong to the canonical detail/closure screen.
export function MobileSimpleFlow() {
 const router=useRouter();
 const [loading,setLoading]=useState(false);
 const {data:workOrders=[],error}=useSWR<WorkOrder[]>('/api/maintenance/work-orders?status=open&limit=5',fetcher);
 async function handleQRScanned(code:string) {
   const value=code.trim();
   if(!value){toast.error('Ingresa un código de OT válido.');return;}
   const matches=workOrders.filter(w=>w.work_order_number===value||w.id===value);
   if(matches.length!==1){toast.error(matches.length?'El código coincide con más de una OT.':'Orden de trabajo no encontrada');return;}
   const wo=matches[0];
   setLoading(true);
   router.push('/dashboard/mantenimiento/ordenes-trabajo/'+encodeURIComponent(wo.id));
 }
 return <div className="min-h-screen bg-background p-4"><div className="max-w-md mx-auto space-y-4">
   <header className="text-center mb-6"><h1 className="text-2xl font-bold text-foreground">Panel de Trabajo</h1><p className="text-sm text-muted-foreground">Abre tu orden para iniciar, registrar evidencias y continuar el cierre.</p></header>
   {(error||workOrders.length===0)&&<Alert><AlertCircle className="h-4 w-4"/><AlertDescription>{error?'No se pudieron cargar las órdenes.':'No hay órdenes disponibles en este momento.'}</AlertDescription></Alert>}
   <MobileQrCard onQRScanned={handleQRScanned} loading={loading} workOrders={workOrders}/>
 </div></div>;
}


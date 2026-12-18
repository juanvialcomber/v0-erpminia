'use client';

import Link from 'next/link';
import { ArrowLeft,ArrowRight,ShieldCheck,UserRound } from 'lucide-react';
import { useModuleAccess } from '@/hooks/use-module-access';
import { StatePanel } from '@/components/ui/state-panel';
import { GENERAL_MANAGEMENT_HREF } from '@/lib/dashboard/general-management.mjs';
import { managementProfile } from '@/lib/dashboard/management-profile.mjs';

const permissions = {admin:'Acceso administrativo',edit:'Edición en el módulo',read:'Solo lectura',
  mixed:'Acceso según sección',unavailable:'Sin acceso habilitado'};
const linkStyle="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ManagementProfilePage() {
  const access = useModuleAccess();
  if (access.error) return <StatePanel tone="error" title="No se pudieron verificar tus permisos"/>;
  if (!access.ready) return <StatePanel tone="loading" title="Verificando perfil"/>;
  const profile = managementProfile(access);
  if (!profile) return <section className="space-y-3">
    <StatePanel tone="warning" title="Vista reservada a Gerencia General" description="No se mostraron datos del perfil ni de sus módulos."/>
    <Link href="/dashboard" className={linkStyle}>Volver a mi espacio</Link>
  </section>;

  return <main className="mx-auto w-full max-w-4xl space-y-5" aria-labelledby="management-profile-title">
    <Link href={GENERAL_MANAGEMENT_HREF} prefetch={false} className={linkStyle}>
      <ArrowLeft aria-hidden="true" className="size-4"/> Volver a Gerencia
    </Link>
    <header className="space-y-2 rounded-lg bg-muted/40 p-5 sm:p-6">
      <p className="text-xs font-medium text-muted-foreground">Gerencia General</p>
      <h1 id="management-profile-title" className="font-heading text-2xl font-light sm:text-3xl">Perfil y accesos</h1>
      <p className="text-sm text-muted-foreground">Revisa los accesos de tu cuenta. Esta vista no permite modificarlos.</p>
    </header>

    <section aria-labelledby="management-identity" className="space-y-3 rounded-lg bg-muted/55 p-5">
      <h2 id="management-identity" className="flex items-center gap-2 text-base font-medium"><UserRound className="size-4" aria-hidden="true"/> Tu cuenta actual</h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Nombre</dt><dd className="mt-1 break-words font-medium">{profile.fullName??'No informado'}</dd></div>
        <div><dt className="text-muted-foreground">Cargo registrado</dt><dd className="mt-1 break-words font-medium">{profile.cargo??'Sin cargo verificado'}</dd></div>
        <div><dt className="text-muted-foreground">Vista activa</dt><dd className="mt-1 font-medium">{profile.mode==='admin_review'?'Revisión administrativa':'Gerencia General'}</dd></div>
      </dl>
      {profile.mode==='admin_review'&&<p className="text-sm text-muted-foreground">Estos son tus propios accesos de administración. No estás viendo el perfil de otra persona.</p>}
    </section>

    <section aria-labelledby="management-permissions" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="management-permissions" className="flex items-center gap-2 text-base font-medium"><ShieldCheck className="size-4" aria-hidden="true"/> Módulos del espacio de Gerencia</h2>
        <p className="text-sm font-medium tabular-nums">{profile.available} de {profile.rows.length} habilitados</p>
      </div>
      <p className="text-sm text-muted-foreground">Los permisos de cada flujo siguen aplicándose. Tener edición en un módulo no da permiso automático para aprobar o pagar.</p>
      <ul className="space-y-2">
        {profile.rows.map(row=><li key={row.key} className="flex flex-col gap-1 rounded-md bg-muted/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0"><p className="font-medium">{row.label}</p><p className="mt-1 text-xs text-muted-foreground">{row.description}</p></div>
          <div className="flex shrink-0 flex-wrap items-center gap-x-4">
            <span className="text-xs text-muted-foreground">{permissions[row.permission]}</span>
            {row.href&&<Link href={row.href} prefetch={false} aria-label={'Abrir '+row.label} className={linkStyle}>Abrir <ArrowRight className="size-4" aria-hidden="true"/></Link>}
          </div>
        </li>)}
      </ul>
      <p className="text-xs leading-relaxed text-muted-foreground">Carteras de proyectos y expedientes específicos conservan sus propios permisos.</p>
    </section>
  </main>;
}

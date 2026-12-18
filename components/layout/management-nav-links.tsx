'use client';

import Link from 'next/link';
import { LayoutDashboard,UserRound } from 'lucide-react';
import { GENERAL_MANAGEMENT_HREF } from '@/lib/dashboard/general-management.mjs';
import { MANAGEMENT_PROFILE_HREF,managementNavigation } from '@/lib/dashboard/management-profile.mjs';
import type { GeneralManagementAccess } from '@/lib/dashboard/general-management.mjs';
import type { Locale } from '@/lib/i18n/dictionaries';
import { cn } from '@/lib/utils';

export function ManagementNavLinks({access,pathname,locale,onNavigate}:{access:GeneralManagementAccess;pathname:string;locale:Locale;onNavigate:()=>void}) {
  const nav = managementNavigation(access,pathname);
  if (!nav) return null;
  const es = locale === 'es';
  const links = [
    {href:GENERAL_MANAGEMENT_HREF,label:nav.mode==='admin_review'?(es?'Gerencia · revisión':'Management · review'):(es?'Gerencia General':'General Management'),icon:LayoutDashboard,active:nav.overviewActive},
    {href:MANAGEMENT_PROFILE_HREF,label:es?'Perfil y accesos':'Profile and access',icon:UserRound,active:nav.profileActive},
  ];
  return <div className="space-y-1.5" role="group" aria-label={es?'Espacio de Gerencia':'Management workspace'}>
    {links.map(({href,label,icon:Icon,active})=><Link key={href} href={href} prefetch={false} onClick={onNavigate}
      aria-current={active?'page':undefined} className={cn('flex min-h-11 items-center gap-2 rounded-md px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active?'bg-sidebar-accent font-medium text-sidebar-accent-foreground':'hover:bg-sidebar-accent/65')}>
      <Icon className="size-4 shrink-0" aria-hidden="true"/>{label}
    </Link>)}
  </div>;
}

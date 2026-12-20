'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const primary = [
  { key: 'hoy', href: '/dashboard/legal', label: 'Hoy' },
  { key: 'proveedores', href: '/dashboard/legal/contratistas-documentos', label: 'Contratistas' },
  { key: 'contratos', href: '/dashboard/legal/avances-pagos', label: 'Contratos' },
  { key: 'pagos', href: '/dashboard/legal/pagos-facturas', label: 'Pagos y facturas' },
  { key: 'cumplimiento', href: '/dashboard/legal/sernageomin', label: 'Cumplimiento' },
  { key: 'archivo', href: '/dashboard/legal/documentos', label: 'Archivo Legal' },
] as const;

const secondary = [
  { group: 'hoy', href: '/dashboard/legal/inbox', label: 'Pendientes' },
  { group: 'hoy', href: '/dashboard/legal/casos', label: 'Casos legales' },
  { group: 'proveedores', href: '/dashboard/legal/aplicabilidad-eecc', label: 'Requisitos EECC' },
  { group: 'proveedores', href: '/dashboard/legal/transportistas', label: 'Transportistas' },
  { group: 'contratos', href: '/dashboard/legal/control-contractual', label: 'Control contractual' },
  { group: 'contratos', href: '/dashboard/legal/avances-contractistas', label: 'Avances históricos' },
  { group: 'cumplimiento', href: '/dashboard/legal/compliance-360', label: 'Seguimiento regulatorio' },
  { group: 'cumplimiento', href: '/dashboard/legal/plazos-fatales', label: 'Plazos fatales' },
  { group: 'cumplimiento', href: '/dashboard/legal/propiedad-minera', label: 'Propiedad minera' },
  { group: 'cumplimiento', href: '/dashboard/legal/permisos-licencias', label: 'Permisos y licencias' },
  { group: 'archivo', href: '/dashboard/legal/importar', label: 'Importar desde Excel' },
] as const;

const isActive = (pathname: string, href: string) => pathname === href
  || (href !== '/dashboard/legal' && pathname.startsWith(href + '/'));

export default function LegalLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname().replace(/\/$/, '');
  const secondaryPage = secondary.find((item) => isActive(pathname, item.href));
  const primaryPage = primary.find((item) => isActive(pathname, item.href));
  const section = secondaryPage?.group ?? primaryPage?.key;
  const sectionLabel = primary.find((item) => item.key === section)?.label;
  const related = secondary.filter((item) => item.group === section);

  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-xl bg-muted/25 p-2 sm:p-3">
        <p className="px-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Legal / Elías</p>
        <nav aria-label="Navegación principal de Legal" className="grid grid-cols-3 gap-1 sm:flex sm:flex-wrap">
          {primary.map((item) => (
            <Link key={item.key} href={item.href}
              aria-current={pathname === item.href ? 'page' : section === item.key ? 'location' : undefined}
              className={cn(
                'flex min-h-11 items-center justify-center rounded-md px-2 py-1 text-center text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3',
                section === item.key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}>
              {item.label}
            </Link>
          ))}
        </nav>
        {related.length > 0 && (
          <nav aria-label={`Opciones de ${sectionLabel}`} className="flex flex-wrap gap-1 rounded-md bg-background/45 p-1">
            {related.map((item) => (
              <Link key={item.href} href={item.href}
                aria-current={pathname === item.href ? 'page' : isActive(pathname, item.href) ? 'location' : undefined}
                className={cn(
                  'inline-flex min-h-10 items-center rounded px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive(pathname, item.href) ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}>
                {item.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {children}
    </div>
  );
}

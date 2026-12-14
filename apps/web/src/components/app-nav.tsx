"use client";

import {
  Activity,
  Columns3,
  FileInput,
  LayoutDashboard,
  RadioTower,
  Rows3,
  Store,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

const ITEMS = [
  { href: "/overview", label: "Přehled", icon: LayoutDashboard },
  { href: "/jobs", label: "Poptávky", icon: Rows3 },
  { href: "/prospects", label: "Klienti", icon: Store },
  { href: "/pipeline", label: "Pipeline", icon: Columns3 },
  { href: "/sources", label: "Zdroje", icon: RadioTower },
  { href: "/runs", label: "Běhy a AI", icon: Activity },
  { href: "/import", label: "Import", icon: FileInput },
] as const;

/** Hlavní navigace v postranním panelu; aktivní položku určuje aktuální cesta. */
export function AppNav() {
  return <AppNavLinks pathname={usePathname()} />;
}

/** Odkazy navigace; bez cesty (fallback Suspense při prerenderu) nic nezvýrazní. */
export function AppNavLinks({ pathname }: { pathname: string }) {
  return (
    <nav
      aria-label="Hlavní navigace"
      className="-mx-1 overflow-x-auto px-1 lg:mx-0 lg:overflow-visible lg:px-0"
    >
      <ul className="flex gap-1 lg:flex-col">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-sidebar-ring/60 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm whitespace-nowrap outline-none focus-visible:ring-3",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <Icon
                  className={cn("size-4", active ? "text-sidebar-primary" : "")}
                  aria-hidden="true"
                />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

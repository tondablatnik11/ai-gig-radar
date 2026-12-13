"use client";

import { FileInput, Rows3 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

const ITEMS = [
  { href: "/jobs", label: "Poptávky", icon: Rows3 },
  { href: "/import", label: "Import", icon: FileInput },
] as const;

/** Hlavní navigace v postranním panelu; aktivní položku určuje aktuální cesta. */
export function AppNav() {
  return <AppNavLinks pathname={usePathname()} />;
}

/** Odkazy navigace; bez cesty (fallback Suspense při prerenderu) nic nezvýrazní. */
export function AppNavLinks({ pathname }: { pathname: string }) {
  return (
    <nav aria-label="Hlavní navigace">
      <ul className="flex gap-1 lg:flex-col">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-sidebar-ring/60 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none focus-visible:ring-3",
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

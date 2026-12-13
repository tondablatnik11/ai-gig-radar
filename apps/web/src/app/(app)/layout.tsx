import { LogOut } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AppNav, AppNavLinks } from "@/components/app-nav";
import { RadarGlyph } from "@/components/radar-glyph";
import { RadarStatusPanel } from "@/components/radar-status";
import { getSession } from "@/lib/auth";

async function UserMenu() {
  const session = await getSession();
  if (!session) return null;
  return (
    <div className="border-sidebar-border flex items-center gap-2 border-t pt-3">
      <span
        className="text-sidebar-foreground/60 min-w-0 flex-1 truncate text-xs"
        title={session.email ?? undefined}
      >
        {session.email}
      </span>
      <form action="/auth/signout" method="post">
        <button
          type="submit"
          className="text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-sidebar-ring/60 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-3"
        >
          <LogOut className="size-3.5" aria-hidden="true" />
          Odhlásit
        </button>
      </form>
    </div>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col lg:flex-row">
      <aside className="bg-sidebar text-sidebar-foreground flex shrink-0 flex-col gap-5 p-4 lg:sticky lg:top-0 lg:h-dvh lg:w-64 lg:overflow-y-auto">
        <div className="flex items-center justify-between gap-4 lg:flex-col lg:items-stretch lg:gap-6">
          <Link
            href="/jobs"
            className="focus-visible:ring-sidebar-ring/60 flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-3"
          >
            <RadarGlyph className="text-sidebar-foreground" />
            <span className="flex flex-col leading-tight">
              <span className="text-[15px] font-bold tracking-tight">Gig Radar</span>
              <span className="text-sidebar-foreground/55 hidden text-xs sm:block">
                poptávky s AI hodnocením
              </span>
            </span>
          </Link>
          <Suspense fallback={<AppNavLinks pathname="" />}>
            <AppNav />
          </Suspense>
        </div>
        <div className="flex flex-col gap-4 lg:mt-auto">
          <RadarStatusPanel />
          <Suspense fallback={null}>
            <UserMenu />
          </Suspense>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <div className="mx-auto w-full max-w-6xl">{children}</div>
      </main>
    </div>
  );
}

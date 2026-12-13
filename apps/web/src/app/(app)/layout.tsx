import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth";

async function UserMenu() {
  const session = await getSession();
  if (!session) return null;
  return (
    <div className="flex items-center gap-3">
      <span className="text-muted-foreground hidden text-sm sm:inline">{session.email}</span>
      <form action="/auth/signout" method="post">
        <Button type="submit" variant="outline" size="sm">
          Odhlásit
        </Button>
      </form>
    </div>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4">
          <nav className="flex items-center gap-6">
            <Link href="/jobs" className="font-semibold tracking-tight">
              AI Gig Radar
            </Link>
            <Link href="/jobs" className="text-muted-foreground hover:text-foreground text-sm">
              Poptávky
            </Link>
            <Link href="/import" className="text-muted-foreground hover:text-foreground text-sm">
              Import
            </Link>
          </nav>
          <Suspense fallback={null}>
            <UserMenu />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}

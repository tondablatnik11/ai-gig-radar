import { buildBookmarklet } from "@gig-radar/core/import-protocol";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { getServerEnv } from "@/lib/server-env";
import { BookmarkletLink } from "./bookmarklet-link";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Import poptávky" };

export default function ImportPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ImportContent />
    </Suspense>
  );
}

/** Ověření vlastníka čte cookies – proto až při requestu uvnitř Suspense. */
async function ImportContent() {
  await requireOwner();
  const bookmarklet = buildBookmarklet(getServerEnv().APP_BASE_URL);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] leading-tight font-bold tracking-tight">Import poptávky</h1>
        <p className="text-muted-foreground max-w-2xl text-sm">
          Pro portály bez RSS a API, třeba Upwork nebo PeoplePerHour. Poptávku uložte ručně nebo
          bookmarkletem, AI ji vyhodnotí při nejbližším běhu radaru.
        </p>
      </header>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="bg-card border-border rounded-xl border">
          <h2 className="border-border border-b px-5 py-3 text-sm font-semibold">Údaje poptávky</h2>
          <div className="p-5">
            <ImportForm />
          </div>
        </section>
        <section className="bg-accent/60 border-border flex flex-col gap-3 rounded-xl border p-5">
          <h2 className="text-sm font-semibold">Bookmarklet</h2>
          <p className="text-muted-foreground text-sm leading-relaxed">
            Přetáhněte tlačítko na lištu záložek. Na stránce poptávky na něj klikněte, případně
            předtím označte text zadání. Otevře se tento formulář s předvyplněnými údaji.
          </p>
          <BookmarkletLink href={bookmarklet} />
        </section>
      </div>
    </div>
  );
}

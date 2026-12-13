import { buildBookmarklet } from "@gig-radar/core/import-protocol";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import poptávky</h1>
        <p className="text-muted-foreground text-sm">
          Pro portály bez RSS a API (Upwork, PeoplePerHour…): uložte poptávku ručně nebo
          bookmarkletem. Vyhodnotí ji nejbližší běh AI pipeline.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Bookmarklet</CardTitle>
          <CardDescription>
            Přetáhněte tlačítko na lištu záložek. Na stránce poptávky ho klikněte (případně předtím
            označte text zadání) – otevře se toto okno s předvyplněnými údaji.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BookmarkletLink href={bookmarklet} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Údaje poptávky</CardTitle>
        </CardHeader>
        <CardContent>
          <ImportForm />
        </CardContent>
      </Card>
    </div>
  );
}

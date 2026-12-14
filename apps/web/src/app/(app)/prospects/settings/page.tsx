import { getLatestProfile } from "@gig-radar/core/db";
import { DEFAULT_PROFILE } from "@gig-radar/core/profile";
import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { OutreachForm } from "@/components/outreach-form";
import { PageHeader } from "@/components/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";

export const metadata: Metadata = { title: "Balíčky a podpis" };

async function OutreachSettings() {
  const { db } = await requireOwner();
  const profile = await getLatestProfile(db);
  const outreach = profile?.data.outreach ?? DEFAULT_PROFILE.outreach;
  return (
    <>
      {profile && profile.data.outreach.packages.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Profil zatím balíčky nemá. Uložením se do něj zapíšou.
        </p>
      ) : null}
      <OutreachForm initial={outreach.packages.length > 0 ? outreach : DEFAULT_PROFILE.outreach} />
    </>
  );
}

export default function OutreachSettingsPage() {
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/prospects"
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-sm"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Klienti
      </Link>
      <PageHeader
        title="Balíčky a podpis"
        description="Ceny a služby, které AI nabízí ve zprávách k oslovení. Každé uložení vytvoří novou verzi profilu."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <OutreachSettings />
      </Suspense>
    </div>
  );
}

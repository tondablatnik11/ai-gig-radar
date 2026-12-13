import type { Metadata } from "next";
import { Suspense } from "react";
import { RadarGlyph } from "@/components/radar-glyph";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Přihlášení" };

async function LoginFormWithNext({
  searchParams,
}: {
  searchParams: PageProps<"/login">["searchParams"];
}) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  return <LoginForm next={next} />;
}

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center gap-3">
          <RadarGlyph className="text-foreground size-10" />
          <div className="flex flex-col leading-tight">
            <span className="text-xl font-bold tracking-tight">Gig Radar</span>
            <span className="text-muted-foreground text-sm">poptávky s AI hodnocením</span>
          </div>
        </div>
        <section className="bg-card border-border flex flex-col gap-4 rounded-xl border p-6">
          <div className="flex flex-col gap-1">
            <h1 className="text-lg font-semibold">Přihlášení</h1>
            <p className="text-muted-foreground text-sm">
              Soukromá aplikace. Pošleme vám přihlašovací odkaz e-mailem, registrace je vypnutá.
            </p>
          </div>
          <Suspense fallback={<LoginForm />}>
            <LoginFormWithNext searchParams={props.searchParams} />
          </Suspense>
        </section>
      </div>
    </main>
  );
}

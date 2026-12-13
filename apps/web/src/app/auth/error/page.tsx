import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Chyba přihlášení" };

const MESSAGES: Record<string, string> = {
  link: "Přihlašovací odkaz je neplatný nebo už vypršel. Požádejte o nový.",
  not_owner: "Tento účet nemá do aplikace přístup.",
};

async function ErrorMessage({
  searchParams,
}: {
  searchParams: PageProps<"/auth/error">["searchParams"];
}) {
  const params = await searchParams;
  const reason = typeof params.reason === "string" ? params.reason : "";
  return <>{MESSAGES[reason] ?? "Přihlášení se nepodařilo."}</>;
}

export default function AuthErrorPage(props: PageProps<"/auth/error">) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Přihlášení se nepodařilo</CardTitle>
          <CardDescription>
            <Suspense fallback="Přihlášení se nepodařilo.">
              <ErrorMessage searchParams={props.searchParams} />
            </Suspense>
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="text-primary text-sm underline-offset-4 hover:underline"
            >
              Odhlásit a zkusit znovu
            </button>
          </form>
          <Link href="/login" className="text-primary text-sm underline-offset-4 hover:underline">
            Zpět na přihlášení
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}

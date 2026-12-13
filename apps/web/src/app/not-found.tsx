import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 p-6">
      <h1 className="text-xl font-semibold">Stránka nenalezena</h1>
      <p className="text-muted-foreground text-sm">
        Hledaná stránka neexistuje nebo k ní nemáte přístup.
      </p>
      <Link href="/jobs" className="text-primary text-sm underline-offset-4 hover:underline">
        Zpět na poptávky
      </Link>
    </main>
  );
}

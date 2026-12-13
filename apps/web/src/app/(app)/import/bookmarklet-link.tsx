"use client";

import { useEffect, useRef } from "react";

/**
 * Odkaz s javascript: URL. React 19 javascript: URL v href blokuje, proto ho nastavujeme
 * přímo na DOM elementu – hodnotu skládá server z APP_BASE_URL, nikdy ne z uživatelského vstupu.
 */
export function BookmarkletLink({ href }: { href: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    ref.current?.setAttribute("href", href);
  }, [href]);
  return (
    <a
      ref={ref}
      onClick={(event) => event.preventDefault()}
      className="bg-primary text-primary-foreground inline-flex h-9 cursor-grab items-center rounded-md px-4 text-sm font-medium"
      title="Přetáhněte na lištu záložek"
    >
      + Do Gig Radaru
    </a>
  );
}

import { parseAuthLink } from "@gig-radar/core/auth-link";
import { createLogger } from "@gig-radar/core/logger";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

const log = createLogger("web-auth-confirm");

/**
 * Cíl odkazu z e-mailu: založí session v cookies a přesměruje do aplikace.
 * Přijímá oba tvary odkazu:
 * - `?code=` z výchozí šablony Supabase (PKCE; code verifier je v cookie z /login,
 *   takže funguje jen ve stejném prohlížeči, ve kterém se o odkaz žádalo),
 * - `?token_hash=&type=` z vlastní šablony (funguje i na jiném zařízení).
 */
export async function GET(request: NextRequest) {
  const link = parseAuthLink(request.nextUrl.searchParams);

  if (link.kind === "invalid") {
    log.warn(
      {
        reason: link.reason,
        providerCode: link.reason === "provider_error" ? link.providerCode : undefined,
      },
      "Přihlašovací odkaz je neplatný",
    );
    redirect("/auth/error?reason=link");
  }

  const supabase = await createClient();
  const { error } =
    link.kind === "code"
      ? await supabase.auth.exchangeCodeForSession(link.code)
      : await supabase.auth.verifyOtp({ type: link.type, token_hash: link.tokenHash });

  if (error) {
    log.warn(
      { flow: link.kind, status: error.status, code: error.code },
      "Ověření přihlašovacího odkazu selhalo",
    );
    redirect("/auth/error?reason=link");
  }

  log.info({ flow: link.kind }, "Přihlášení odkazem OK");
  redirect(link.next);
}

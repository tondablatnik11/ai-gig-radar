"use server";

import { createLogger } from "@gig-radar/core/logger";
import { safeRedirectPath } from "@gig-radar/core/url";
import { z } from "zod";
import { getServerEnv } from "@/lib/server-env";
import { createClient } from "@/lib/supabase/server";

export interface LoginState {
  status: "idle" | "sent" | "error";
  message?: string;
}

const log = createLogger("web-login");

const LoginSchema = z.object({
  email: z.email().max(320),
  next: z.string().max(2000).optional(),
});

/**
 * Pošle magic link. Registrace je vypnutá (shouldCreateUser: false), takže odkaz dostane
 * jen existující uživatel. Odpověď je stejná pro existující i neexistující e-mail.
 */
export async function sendMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = LoginSchema.safeParse({
    email: formData.get("email"),
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: "Zadejte platnou e-mailovou adresu." };
  }

  const env = getServerEnv();
  const next = safeRedirectPath(parsed.data.next);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${env.APP_BASE_URL}/auth/confirm?next=${encodeURIComponent(next)}`,
    },
  });

  if (error) {
    // E-mail do logu nepatří; stačí kód a stav
    log.warn({ status: error.status, code: error.code }, "signInWithOtp vrátil chybu");
    if (error.status === 429) {
      return { status: "error", message: "Příliš mnoho pokusů. Zkuste to za pár minut znovu." };
    }
  }

  return {
    status: "sent",
    message: "Pokud je adresa povolená, přišel vám e-mail s přihlašovacím odkazem.",
  };
}

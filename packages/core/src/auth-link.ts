import type { EmailOtpType } from "@supabase/supabase-js";
import { safeRedirectPath } from "./url";

/** Typy OTP, které smí přijít v odkazu z e-mailu. */
export const EMAIL_OTP_TYPES: readonly EmailOtpType[] = [
  "email",
  "magiclink",
  "signup",
  "invite",
  "recovery",
  "email_change",
];

export type AuthLink =
  /** Výchozí šablona Supabase: /verify přesměruje s ?code= (PKCE, jen ve stejném prohlížeči). */
  | { kind: "code"; code: string; next: string }
  /** Vlastní šablona s {{ .TokenHash }}: funguje i na jiném zařízení. */
  | { kind: "otp"; tokenHash: string; type: EmailOtpType; next: string }
  | { kind: "invalid"; reason: "missing_params" | "unknown_otp_type"; next: string };

const DEFAULT_NEXT = "/jobs";

/**
 * Cíl po přihlášení: jen cesta v aplikaci a nikdy zpět do přihlašování
 * (např. `next=/auth/signout` by po přihlášení skončil na GET odhlášení).
 */
function postLoginPath(value: string | null): string {
  const path = safeRedirectPath(value, DEFAULT_NEXT);
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (pathname === "/login" || pathname === "/auth" || pathname.startsWith("/auth/")) {
    return DEFAULT_NEXT;
  }
  return path;
}

/** Rozpozná, jaký přihlašovací odkaz přišel do /auth/confirm. */
export function parseAuthLink(params: URLSearchParams): AuthLink {
  const next = postLoginPath(params.get("next"));
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const code = params.get("code");

  if (tokenHash) {
    if (type && (EMAIL_OTP_TYPES as readonly string[]).includes(type)) {
      return { kind: "otp", tokenHash, type: type as EmailOtpType, next };
    }
    return { kind: "invalid", reason: "unknown_otp_type", next };
  }
  if (code) return { kind: "code", code, next };
  return { kind: "invalid", reason: "missing_params", next };
}

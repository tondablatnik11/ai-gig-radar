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
  | { kind: "invalid"; reason: "missing_params" | "unknown_otp_type"; next: string }
  /** Supabase /verify odkaz odmítl (např. prošlý) a přesměroval s ?error_code= */
  | { kind: "invalid"; reason: "provider_error"; providerCode: string; next: string };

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

/** Kód chyby od Supabase jde do logu – jen bezpečné znaky a omezená délka. */
function sanitizeProviderCode(value: string | null): string {
  const cleaned = (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 40);
  return cleaned || "unknown";
}

/** Rozpozná, jaký přihlašovací odkaz přišel do /auth/confirm. */
export function parseAuthLink(params: URLSearchParams): AuthLink {
  const next = postLoginPath(params.get("next"));
  if (params.has("error") || params.has("error_code")) {
    return {
      kind: "invalid",
      reason: "provider_error",
      providerCode: sanitizeProviderCode(params.get("error_code") ?? params.get("error")),
      next,
    };
  }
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

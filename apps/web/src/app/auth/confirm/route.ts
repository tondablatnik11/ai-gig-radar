import type { EmailOtpType } from "@supabase/supabase-js";
import { createLogger } from "@gig-radar/core/logger";
import { safeRedirectPath } from "@gig-radar/core/url";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

const log = createLogger("web-auth-confirm");
const OTP_TYPES: readonly EmailOtpType[] = [
  "email",
  "magiclink",
  "signup",
  "invite",
  "recovery",
  "email_change",
];

/** Cíl odkazu z e-mailu: ověří token_hash, založí session v cookies a přesměruje. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const next = safeRedirectPath(params.get("next"));

  if (tokenHash && type && (OTP_TYPES as readonly string[]).includes(type)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({
      type: type as EmailOtpType,
      token_hash: tokenHash,
    });
    if (!error) redirect(next);
    log.warn({ status: error.status, code: error.code }, "verifyOtp selhal");
  }

  redirect("/auth/error?reason=link");
}

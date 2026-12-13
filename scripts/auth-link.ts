/**
 * Vývojový přihlašovací odkaz pro vlastníka bez posílání e-mailu.
 * Vestavěné SMTP Supabase pošle jen ~2 e-maily za hodinu, při vývoji to nestačí.
 *
 *   pnpm auth:link
 *
 * Odkaz vydá admin API (secret klíč), platí jednou a po dobu OTP expirace projektu.
 * Vypisuje se jen do terminálu, nikdy do logu. Funguje jen pro lokální APP_BASE_URL.
 */
import { createServiceClient } from "@gig-radar/core/db";
import { SeedEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLogger } from "@gig-radar/core/logger";
import { loadLocalEnv } from "./lib/local-env";
import { buildLoginLink, isLocalBaseUrl } from "./lib/login-link";

loadLocalEnv();
const log = createLogger("auth-link");

async function main(): Promise<void> {
  const env = parseEnv(SeedEnvSchema);
  if (!isLocalBaseUrl(env.APP_BASE_URL)) {
    throw new Error("APP_BASE_URL není lokální adresa – skript je jen pro vývoj na localhostu");
  }
  const db = createServiceClient(env);

  const { data, error } = await db.auth.admin.generateLink({
    type: "magiclink",
    email: env.OWNER_EMAIL.toLowerCase(),
  });
  if (error || !data.user) {
    throw new Error(
      `Vydání odkazu selhalo (${error?.code ?? "bez uživatele"}) – proběhl pnpm db:seed?`,
    );
  }

  // Odkaz by bez záznamu v app_owner skončil na stránce "nemáte přístup"
  const { data: owner, error: ownerError } = await db
    .from("app_owner")
    .select("user_id")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (ownerError) throw new Error(`Kontrola app_owner selhala: ${ownerError.message}`);
  if (!owner) throw new Error("Uživatel není v app_owner – spusťte pnpm db:seed");

  const link = buildLoginLink(env.APP_BASE_URL, data.properties.hashed_token, "/jobs");
  log.info("Přihlašovací odkaz vydán (platí jednou)");
  // Záměrně console.log: odkaz je přihlašovací údaj, do strukturovaného logu nepatří
  console.log(`\nOtevřete v prohlížeči (platí jednou):\n\n${link}\n`);
}

main().catch((error: unknown) => {
  log.fatal({ err: error }, "auth:link selhal");
  process.exit(1);
});

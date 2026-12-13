/**
 * Seed databáze (idempotentní – lze pouštět opakovaně):
 *   1. vlastník aplikace (auth uživatel podle OWNER_EMAIL + záznam v app_owner),
 *   2. zdroje "mock" a "manual",
 *   3. profil v1 z DEFAULT_PROFILE (jen pokud ještě žádný profil není).
 *
 *   pnpm db:seed
 */
import {
  createServiceClient,
  getLatestProfile,
  saveProfile,
  upsertSource,
} from "@gig-radar/core/db";
import { SeedEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLogger } from "@gig-radar/core/logger";
import { DEFAULT_PROFILE } from "@gig-radar/core/profile";
import { loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("seed");

async function main(): Promise<void> {
  const env = parseEnv(SeedEnvSchema);
  const db = createServiceClient(env);
  const ownerEmail = env.OWNER_EMAIL.toLowerCase();

  // 1) Vlastník – hledáme existujícího uživatele, jinak ho založíme (bez hesla, jen magic link)
  let ownerId: string | undefined;
  for (let page = 1; !ownerId; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Načtení uživatelů selhalo: ${error.message}`);
    ownerId = data.users.find((user) => user.email?.toLowerCase() === ownerEmail)?.id;
    if (data.users.length < 200) break;
  }
  if (ownerId) {
    log.info("Uživatel vlastníka už existuje");
  } else {
    const { data, error } = await db.auth.admin.createUser({
      email: ownerEmail,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`Založení uživatele selhalo: ${error?.message}`);
    ownerId = data.user.id;
    log.info("Uživatel vlastníka založen");
  }

  const { error: ownerError } = await db
    .from("app_owner")
    .upsert({ user_id: ownerId }, { onConflict: "user_id", ignoreDuplicates: true });
  if (ownerError) throw new Error(`Zápis app_owner selhal: ${ownerError.message}`);

  // 2) Zdroje
  const sources = await Promise.all([
    upsertSource(db, {
      slug: "mock",
      name: "Mock (vývojová data)",
      type: "mock",
      language: "mixed",
    }),
    upsertSource(db, {
      slug: "manual",
      name: "Ruční import / bookmarklet",
      type: "manual",
      language: "mixed",
    }),
    // Veřejný výpis poptávek webtrh.cz (robots.txt povoluje, RSS/API vypnuté)
    upsertSource(db, {
      slug: "webtrh",
      name: "Webtrh.cz – poptávky",
      type: "html",
      language: "cs",
      config: { parser: "webtrh", listUrl: "https://webtrh.cz/poptavky/", maxDetails: 15 },
    }),
  ]);
  log.info({ sources: sources.map((s) => ({ slug: s.slug, enabled: s.enabled })) }, "Zdroje OK");

  // 3) Profil – výchozí jen při prvním spuštění, uživatelské verze nepřepisujeme
  const current = await getLatestProfile(db);
  if (current) {
    log.info({ version: current.version }, "Profil už existuje, nechávám beze změny");
  } else {
    const version = await saveProfile(db, DEFAULT_PROFILE, "Výchozí profil (seed)");
    log.info({ version }, "Výchozí profil uložen");
  }

  log.info("Seed hotový");
}

main().catch((error: unknown) => {
  log.fatal({ err: error }, "Seed selhal");
  process.exit(1);
});

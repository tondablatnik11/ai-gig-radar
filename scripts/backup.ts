/**
 * Týdenní záloha klíčových tabulek do privátního Supabase Storage bucketu `backups`.
 *
 *   pnpm db:backup             záloha + smazání záloh nad limit (posledních 8)
 *   pnpm db:backup --dry-run   jen spočítá řádky
 *
 * Každá tabulka = backups/<YYYY-MM-DD>/<tabulka>.json.gz; manifest.json s počty řádků.
 * Obnova: stáhnout soubor v Supabase dashboardu (Storage → backups), rozbalit, vložit přes SQL.
 */
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import {
  BACKUP_BUCKET,
  BACKUP_TABLES,
  backupFolder,
  expiredBackupFolders,
} from "@gig-radar/core/backup";
import { createServiceClient, type DbClient } from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLogger } from "@gig-radar/core/logger";
import { loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("backup");
const PAGE = 1000;

/** Stránkování potřebuje stabilní řazení podle PK (profile: version, outcomes: job_id, ostatní id). */
const ORDER_COLUMN: Partial<Record<string, string>> = { profile: "version", outcomes: "job_id" };

async function dumpTable(db: DbClient, table: string): Promise<unknown[]> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from(table as "jobs")
      .select("*")
      .order((ORDER_COLUMN[table] ?? "id") as "id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
  const env = parseEnv(ServerEnvSchema);
  const db = createServiceClient(env);
  const now = new Date();
  const folder = backupFolder(now);
  const storage = db.storage.from(BACKUP_BUCKET);
  const counts: Record<string, number> = {};
  let bytes = 0;

  for (const table of BACKUP_TABLES) {
    const rows = await dumpTable(db, table);
    counts[table] = rows.length;
    if (values["dry-run"]) continue;
    const body = gzipSync(Buffer.from(JSON.stringify(rows)));
    bytes += body.byteLength;
    const { error } = await storage.upload(`${folder}/${table}.json.gz`, body, {
      contentType: "application/gzip",
      upsert: true,
    });
    if (error) throw new Error(`Nahrání ${table} selhalo: ${error.message}`);
  }

  if (!values["dry-run"]) {
    const manifest = { created_at: now.toISOString(), tables: counts };
    const { error } = await storage.upload(
      `${folder}/manifest.json`,
      Buffer.from(JSON.stringify(manifest, null, 2)),
      { contentType: "application/json", upsert: true },
    );
    if (error) throw new Error(`Nahrání manifestu selhalo: ${error.message}`);

    // Retence: složky starších záloh nad limit smažeme
    const { data: entries, error: listError } = await storage.list("", { limit: 1000 });
    if (listError) throw new Error(`Výpis záloh selhal: ${listError.message}`);
    for (const old of expiredBackupFolders((entries ?? []).map((entry) => entry.name))) {
      const { data: files, error: filesError } = await storage.list(old, { limit: 1000 });
      if (filesError) throw new Error(`Výpis ${old} selhal: ${filesError.message}`);
      const paths = (files ?? []).map((file) => `${old}/${file.name}`);
      if (paths.length > 0) {
        const { error: removeError } = await storage.remove(paths);
        if (removeError) throw new Error(`Smazání ${old} selhalo: ${removeError.message}`);
      }
      log.info({ folder: old, files: paths.length }, "Stará záloha smazána");
    }
  }

  console.log(
    `\n${values["dry-run"] ? "Dry-run" : `Záloha ${BACKUP_BUCKET}/${folder}`} – ${(bytes / 1024).toFixed(1)} KiB gzip`,
  );
  console.table(counts);
  return 0;
}

main()
  // exitCode místo process.exit(): na Windows exit hned po fetch padá v libuv
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    log.fatal({ err: error instanceof Error ? error.message : String(error) }, "Záloha selhala");
    process.exitCode = 1;
  });

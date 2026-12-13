/**
 * Obal nad Supabase CLI pro práci s cloud databází (lokální Docker na tomto stroji nejde).
 *
 *   pnpm db:push            aplikuje nové migrace ze supabase/migrations (CLI se zeptá na potvrzení)
 *   pnpm db:push --dry-run  jen vypíše, co by se aplikovalo
 *   pnpm db:types           vygeneruje packages/core/src/db/database.types.ts
 *
 * Connection string bere ze SUPABASE_DB_URL (.env.local nebo prostředí) a nikdy ho nevypisuje.
 */
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createLogger } from "@gig-radar/core/logger";
import { REPO_ROOT, loadLocalEnv } from "./lib/local-env";

const log = createLogger("db-cli");
const CLI = resolve(REPO_ROOT, "node_modules", "supabase", "dist", "supabase.js");
const TYPES_FILE = resolve(REPO_ROOT, "packages", "core", "src", "db", "database.types.ts");

interface CliResult {
  code: number;
  stdout: string;
}

/** Spustí Supabase CLI přímo přes node (bez shellu, takže heslo v URL nejde přes příkazovou řádku shellu). */
function runCli(args: string[], captureStdout: boolean): Promise<CliResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: REPO_ROOT,
      stdio: ["inherit", captureStdout ? "pipe" : "inherit", "inherit"],
      env: process.env,
    });
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolvePromise({ code: code ?? 1, stdout }));
  });
}

function requireDbUrl(): string {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) {
    log.error(
      "Chybí SUPABASE_DB_URL. Vyplňte ho v .env.local podle docs/SETUP-SUPABASE.md (Connect → Session pooler).",
    );
    process.exit(1);
  }
  return url;
}

async function push(extraArgs: string[]): Promise<number> {
  const url = requireDbUrl();
  log.info({ extraArgs }, "Aplikuji migrace na vzdálenou databázi");
  const { code } = await runCli(["db", "push", `--remote=${url}`, ...extraArgs], false);
  if (code === 0) log.info("Migrace hotové");
  else log.error({ code }, "supabase db push skončil chybou");
  return code;
}

async function types(): Promise<number> {
  const url = requireDbUrl();
  log.info("Generuji TypeScript typy ze schématu public");
  const { code, stdout } = await runCli(
    ["gen", "types", "--lang=typescript", "--schema", "public", `--remote=${url}`],
    true,
  );
  if (code !== 0 || !stdout.includes("export type Database")) {
    log.error({ code }, "Generování typů selhalo, soubor zůstává beze změny");
    return code === 0 ? 1 : code;
  }
  const header = "// Vygenerováno příkazem `pnpm db:types` – needitovat ručně.\n\n";
  await writeFile(TYPES_FILE, header + stdout, "utf8");
  log.info({ file: TYPES_FILE }, "Typy uloženy");
  return 0;
}

async function main(): Promise<void> {
  const loaded = loadLocalEnv();
  if (!loaded) log.debug(".env.local nenalezen, používám jen proměnné prostředí");

  const [command, ...rest] = process.argv.slice(2);
  let code: number;
  switch (command) {
    case "push":
      code = await push(rest);
      break;
    case "types":
      code = await types();
      break;
    default:
      log.error({ command }, "Neznámý příkaz. Použití: tsx scripts/db.ts <push|types> [flagy]");
      code = 1;
  }
  process.exit(code);
}

main().catch((error: unknown) => {
  log.fatal({ err: error }, "Neočekávaná chyba");
  process.exit(1);
});

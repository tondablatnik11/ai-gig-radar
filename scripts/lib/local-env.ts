import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Kořen repozitáře (scripts/lib → ../..). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Načte `.env.local` z kořene repa, pokud existuje. Proměnné, které už jsou v prostředí
 * (GitHub Actions secrets, ručně exportované), mají přednost – Node je nepřepisuje.
 * Vrací true, pokud byl soubor načten.
 */
export function loadLocalEnv(): boolean {
  const file = resolve(REPO_ROOT, ".env.local");
  if (!existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}

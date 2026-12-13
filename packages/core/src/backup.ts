// Týdenní záloha klíčových tabulek do privátního bucketu `backups` (Supabase Storage).
// Struktura: backups/<YYYY-MM-DD>/<tabulka>.json.gz + manifest.json; drží se posledních N záloh.

export const BACKUP_BUCKET = "backups";

/**
 * Zálohované tabulky. Bez llm_calls a agent_runs (provozní logy, dají se vygenerovat znovu
 * a llm_calls se po 90 dnech čistí) a bez app_owner (vázaný na auth.users).
 */
export const BACKUP_TABLES = [
  "profile",
  "sources",
  "jobs",
  "analyses",
  "proposals",
  "pipeline_events",
  "feedback",
  "outcomes",
  "work_logs",
  "samples",
  "market_reports",
  "eval_cases",
  "notifications",
  "runs",
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

export const BACKUP_KEEP = 8;

const DATE_FOLDER = /^\d{4}-\d{2}-\d{2}$/;

export function backupFolder(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Složky záloh, které už se nevejdou do posledních `keep` (nejstarší první). */
export function expiredBackupFolders(folders: readonly string[], keep = BACKUP_KEEP): string[] {
  const dated = folders.filter((name) => DATE_FOLDER.test(name)).sort();
  return dated.slice(0, Math.max(0, dated.length - keep));
}

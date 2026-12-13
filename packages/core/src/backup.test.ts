import { describe, expect, it } from "vitest";
import { BACKUP_TABLES, backupFolder, expiredBackupFolders } from "./backup";

describe("zálohy", () => {
  it("složka podle data UTC", () => {
    expect(backupFolder(new Date("2026-12-14T03:41:00Z"))).toBe("2026-12-14");
  });

  it("drží posledních N, ostatní složky ignoruje", () => {
    const folders = ["2026-10-05", "2026-12-07", "2026-11-30", "jine", "2026-10-12", "2026-12-14"];
    expect(expiredBackupFolders(folders, 3)).toEqual(["2026-10-05", "2026-10-12"]);
    expect(expiredBackupFolders(folders, 10)).toEqual([]);
  });

  it("nezálohuje provozní logy a vazbu na auth", () => {
    expect(BACKUP_TABLES).toContain("jobs");
    expect(BACKUP_TABLES).not.toContain("llm_calls");
    expect(BACKUP_TABLES).not.toContain("app_owner");
  });
});

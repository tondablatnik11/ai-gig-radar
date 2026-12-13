"use server";

import { getSourceBySlug, upsertJobs } from "@gig-radar/core/db";
import { ImportFormSchema, importFormToJob } from "@gig-radar/core/import";
import { createLogger } from "@gig-radar/core/logger";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";

export interface ImportState {
  status: "idle" | "error";
  message?: string;
  fieldErrors?: Record<string, string>;
}

const log = createLogger("web-import");

/**
 * Uloží ručně importovanou poptávku do zdroje "manual". Poptávka jde do fronty AI
 * (analysis_status = pending) a vyhodnotí ji nejbližší běh pipeline.
 */
export async function importJob(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const { db } = await requireOwner();
  const parsed = ImportFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      fieldErrors[key] ??= issue.message;
    }
    return { status: "error", message: "Zkontrolujte zvýrazněná pole.", fieldErrors };
  }

  const source = await getSourceBySlug(db, "manual");
  if (!source)
    return { status: "error", message: "Zdroj „manual“ v databázi chybí (spusťte seed)." };

  const job = importFormToJob(parsed.data, new Date());
  const result = await upsertJobs(db, source.id, [job]);
  const { data, error } = await db
    .from("jobs")
    .select("id")
    .eq("source_id", source.id)
    .eq("external_id", job.externalId)
    .single();
  if (error || !data) {
    log.error({ code: error?.code }, "Importovanou poptávku se nepodařilo dohledat");
    return { status: "error", message: "Uložení se nepodařilo, zkuste to znovu." };
  }
  log.info(
    { job_id: data.id, inserted: result.inserted, updated: result.updated },
    "Poptávka importována",
  );
  redirect(`/jobs/${data.id}`);
}

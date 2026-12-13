"use server";

import { changeJobStatus, requeueJobAnalysis, setSourceEnabled } from "@gig-radar/core/db";
import { createLogger } from "@gig-radar/core/logger";
import { JobStatusSchema } from "@gig-radar/core/schemas";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";

// Akce nad poptávkami a zdroji. Každá ověří vlastníka (RLS je druhá pojistka).

const log = createLogger("web-actions");

export interface ActionResult {
  ok: boolean;
  message?: string;
}

const IdSchema = z.number().int().positive();

export async function updateJobStatus(jobId: number, status: string): Promise<ActionResult> {
  const id = IdSchema.safeParse(jobId);
  const parsed = JobStatusSchema.safeParse(status);
  if (!id.success || !parsed.success) return { ok: false, message: "Neplatný požadavek." };
  const { db } = await requireOwner();
  try {
    await changeJobStatus(db, id.data, parsed.data);
  } catch (error) {
    log.error(
      { jobId: id.data, err: error instanceof Error ? error.message : String(error) },
      "Změna stavu selhala",
    );
    return { ok: false, message: "Stav se nepodařilo změnit." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function requeueAnalysis(jobId: number): Promise<ActionResult> {
  const id = IdSchema.safeParse(jobId);
  if (!id.success) return { ok: false, message: "Neplatný požadavek." };
  const { db } = await requireOwner();
  try {
    await requeueJobAnalysis(db, id.data);
  } catch (error) {
    log.error(
      { jobId: id.data, err: error instanceof Error ? error.message : String(error) },
      "Zařazení k analýze selhalo",
    );
    return { ok: false, message: "Poptávku se nepodařilo zařadit k novému vyhodnocení." };
  }
  revalidatePath(`/jobs/${id.data}`);
  return { ok: true, message: "Zařazeno. AI ji znovu vyhodnotí při příštím běhu radaru." };
}

export async function toggleSource(sourceId: number, enabled: boolean): Promise<ActionResult> {
  const id = IdSchema.safeParse(sourceId);
  if (!id.success || typeof enabled !== "boolean")
    return { ok: false, message: "Neplatný požadavek." };
  const { db } = await requireOwner();
  try {
    await setSourceEnabled(db, id.data, enabled);
  } catch (error) {
    log.error(
      { sourceId: id.data, err: error instanceof Error ? error.message : String(error) },
      "Změna zdroje selhala",
    );
    return { ok: false, message: "Zdroj se nepodařilo změnit." };
  }
  revalidatePath("/sources");
  return { ok: true };
}

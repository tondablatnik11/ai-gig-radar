"use server";

import {
  BUSINESS_STATUSES,
  getLatestProfile,
  requeueProspect as requeueProspectDb,
  saveProfile,
  setRegionEnabled,
  updateBusinessNotes,
  updateBusinessStatus,
} from "@gig-radar/core/db";
import { createLogger } from "@gig-radar/core/logger";
import { revalidatePath } from "next/cache";
import { OutreachSchema } from "@gig-radar/core/schemas";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import type { ActionResult } from "../job-actions";

// Akce záložky Klienti. Každá ověří vlastníka (RLS je druhá pojistka).

const log = createLogger("prospect-actions");

const RegionCodeSchema = z.string().regex(/^CZ-\d{2}$/);
const IdSchema = z.number().int().positive();
const StatusSchema = z.enum(BUSINESS_STATUSES);
const NotesSchema = z.string().max(2000);

export async function toggleRegion(code: string, enabled: boolean): Promise<ActionResult> {
  const parsed = RegionCodeSchema.safeParse(code);
  if (!parsed.success || typeof enabled !== "boolean") {
    return { ok: false, message: "Neplatný požadavek." };
  }
  const { db } = await requireOwner();
  try {
    await setRegionEnabled(db, parsed.data, enabled);
  } catch (error) {
    log.error(
      { region: parsed.data, err: error instanceof Error ? error.message : String(error) },
      "Přepnutí kraje selhalo",
    );
    return { ok: false, message: "Kraj se nepodařilo přepnout." };
  }
  revalidatePath("/prospects");
  return { ok: true };
}

export async function setProspectStatus(
  id: number,
  status: string,
  notes?: string,
): Promise<ActionResult> {
  const parsedId = IdSchema.safeParse(id);
  const parsedStatus = StatusSchema.safeParse(status);
  const parsedNotes = notes === undefined ? null : NotesSchema.safeParse(notes);
  if (!parsedId.success || !parsedStatus.success || (parsedNotes && !parsedNotes.success)) {
    return { ok: false, message: "Neplatný požadavek." };
  }
  const { db } = await requireOwner();
  try {
    await updateBusinessStatus(
      db,
      parsedId.data,
      parsedStatus.data,
      parsedNotes?.success ? parsedNotes.data : undefined,
    );
  } catch (error) {
    log.error(
      { id: parsedId.data, err: error instanceof Error ? error.message : String(error) },
      "Změna stavu podniku selhala",
    );
    return { ok: false, message: "Stav se nepodařilo změnit." };
  }
  revalidatePath("/prospects", "layout");
  return { ok: true };
}

/** Uloží poznámku k podniku (stav se nemění). */
export async function saveProspectNotes(id: number, notes: string): Promise<ActionResult> {
  const parsedId = IdSchema.safeParse(id);
  const parsedNotes = NotesSchema.safeParse(notes);
  if (!parsedId.success || !parsedNotes.success) {
    return { ok: false, message: "Poznámka může mít nejvýš 2000 znaků." };
  }
  const { db } = await requireOwner();
  try {
    await updateBusinessNotes(db, parsedId.data, parsedNotes.data);
  } catch (error) {
    log.error(
      { id: parsedId.data, err: error instanceof Error ? error.message : String(error) },
      "Uložení poznámky selhalo",
    );
    return { ok: false, message: "Poznámku se nepodařilo uložit." };
  }
  revalidatePath(`/prospects/${parsedId.data}`);
  return { ok: true };
}

/** „Prověřit znovu“: podnik se zařadí do příštího běhu auditu. */
export async function requeueProspect(id: number): Promise<ActionResult> {
  const parsedId = IdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, message: "Neplatný požadavek." };
  const { db } = await requireOwner();
  try {
    await requeueProspectDb(db, parsedId.data);
  } catch (error) {
    log.error(
      { id: parsedId.data, err: error instanceof Error ? error.message : String(error) },
      "Zařazení k novému auditu selhalo",
    );
    return { ok: false, message: "Podnik se nepodařilo zařadit k prověření." };
  }
  revalidatePath(`/prospects/${parsedId.data}`);
  return { ok: true };
}

/** Uloží balíčky služeb a podpis jako novou verzi profilu. */
export async function saveOutreach(input: unknown): Promise<ActionResult> {
  const parsed = OutreachSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: issue ? `Neplatný údaj: ${issue.message}` : "Neplatné údaje." };
  }
  const ids = parsed.data.packages.map((item) => item.id);
  if (new Set(ids).size !== ids.length) {
    return { ok: false, message: "Dva balíčky mají stejný název." };
  }
  const { db } = await requireOwner();
  try {
    const latest = await getLatestProfile(db);
    if (!latest) return { ok: false, message: "Profil ještě neexistuje." };
    await saveProfile(db, { ...latest.data, outreach: parsed.data }, "Balíčky a podpis");
  } catch (error) {
    log.error(
      { err: error instanceof Error ? error.message : String(error) },
      "Uložení balíčků selhalo",
    );
    return { ok: false, message: "Balíčky se nepodařilo uložit." };
  }
  revalidatePath("/prospects/settings");
  return { ok: true };
}

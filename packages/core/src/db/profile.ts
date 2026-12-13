import { ProfileDataSchema, type ProfileData } from "../schemas/profile";
import { assertNoError, type DbClient } from "./client";
import type { Json } from "./database.types";

export interface StoredProfile {
  version: number;
  data: ProfileData;
  note: string | null;
  createdAt: string;
}

/** Poslední verze profilu (validovaná Zodem), nebo null, pokud ještě žádná není. */
export async function getLatestProfile(db: DbClient): Promise<StoredProfile | null> {
  const { data, error } = await db
    .from("profile")
    .select("version, data, note, created_at")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  assertNoError(error, "Načtení profilu");
  if (!data) return null;
  const parsed = ProfileDataSchema.safeParse(data.data);
  if (!parsed.success) {
    throw new Error(`Profil verze ${data.version} neodpovídá schématu`, { cause: parsed.error });
  }
  return { version: data.version, data: parsed.data, note: data.note, createdAt: data.created_at };
}

/** Uloží novou verzi profilu (insert-only) a vrátí její číslo. */
export async function saveProfile(db: DbClient, data: ProfileData, note?: string): Promise<number> {
  const valid = ProfileDataSchema.parse(data);
  const { data: version, error } = await db.rpc("save_profile", {
    p_data: valid as unknown as Json,
    ...(note ? { p_note: note } : {}),
  });
  assertNoError(error, "Uložení profilu");
  if (typeof version !== "number") throw new Error("save_profile nevrátil číslo verze");
  return version;
}

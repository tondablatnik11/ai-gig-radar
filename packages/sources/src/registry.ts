import type { SourceType } from "@gig-radar/core/db";
import { htmlAdapter } from "./adapters/html";
import { mockAdapter } from "./adapters/mock";
import type { SourceAdapter } from "./types";

/**
 * Registr adaptérů podle typu zdroje. Nový zdroj = nový adaptér + řádek v tabulce sources.
 * RSS a e-mail zatím nejsou (Reddit robots.txt zakazuje roboty); "manual" nemá fetch (bookmarklet/import).
 */
const ADAPTERS: Partial<Record<SourceType, SourceAdapter<unknown>>> = {
  mock: mockAdapter,
  html: htmlAdapter as SourceAdapter<unknown>,
};

export function getAdapter(type: string): SourceAdapter<unknown> | undefined {
  return Object.hasOwn(ADAPTERS, type) ? ADAPTERS[type as SourceType] : undefined;
}

export function hasFetchAdapter(type: string): boolean {
  return getAdapter(type) !== undefined;
}

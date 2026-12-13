import type { SourceType } from "@gig-radar/core/db";
import type { Logger } from "@gig-radar/core/logger";

/** Konfigurace zdroje tak, jak je uložená v tabulce sources. */
export interface SourceRuntime {
  slug: string;
  config: Record<string, unknown>;
  /** ETag / Last-Modified z minulého běhu (podmíněné požadavky). */
  httpCache: Record<string, unknown>;
}

export interface FetchContext {
  source: SourceRuntime;
  logger: Logger;
  /** Čas běhu – adaptéry ho používají místo Date.now(), aby šly testovat. */
  now: Date;
  signal?: AbortSignal;
}

export interface FetchResult<Raw> {
  items: Raw[];
  /** Nové hodnoty HTTP cache (ETag, Last-Modified), které se uloží ke zdroji. */
  httpCache?: Record<string, string | number | boolean | null | string[]>;
  /** Server odpověděl 304 Not Modified – nic nového. */
  notModified?: boolean;
}

/**
 * Adaptér zdroje poptávek. Jeden adaptér obsluhuje typ zdroje (např. všechny RSS feedy),
 * konkrétní zdroj se liší jen konfigurací v DB.
 * Pravidlo: jen legitimní kanály (RSS, oficiální API, e-mail, bookmarklet) – žádné
 * obcházení anti-bot ochran.
 */
export interface SourceAdapter<Raw = unknown> {
  readonly type: SourceType;
  fetch(ctx: FetchContext): Promise<FetchResult<Raw>>;
  /** Převede surovou položku na kandidáta NormalizedJob (validuje volající). */
  normalize(raw: Raw, ctx: { now: Date }): unknown;
}

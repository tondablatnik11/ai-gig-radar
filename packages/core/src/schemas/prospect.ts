// Hledání klientů: sdílené výčty (bezpečné i pro klientské komponenty – bez DB).

export const BUSINESS_STATUSES = [
  "new",
  "audited",
  "lead",
  "contacted",
  "replied",
  "won",
  "not_interested",
  "ignored",
] as const;
export type BusinessStatus = (typeof BUSINESS_STATUSES)[number];

/** Stavy, ve kterých už podnik řeší uživatel – automatika je nemění. */
export const HANDLED_STATUSES: readonly BusinessStatus[] = [
  "contacted",
  "replied",
  "won",
  "not_interested",
  "ignored",
];

export const BUSINESS_CATEGORIES = [
  "shop",
  "food",
  "accommodation",
  "beauty",
  "crafts",
  "auto",
  "health",
  "sport",
  "education",
  "office",
  "services",
  "other",
] as const;
export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number];

export const SOCIAL_NETWORKS = ["facebook", "instagram", "tiktok", "youtube", "linkedin"] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** Kontroly auditu webu. AI smí zjištění opřít jen o kontroly z tohoto seznamu. */
export const CHECK_IDS = [
  "reachable",
  "https",
  "http_redirect",
  "viewport",
  "copyright_year",
  "generator",
  "legacy_tech",
  "opening_hours",
  "contact_phone",
  "contact_email",
  "address",
  "booking",
  "menu_or_prices",
  "title",
  "meta_description",
  "open_graph",
  "structured_data",
  "social_links",
  "pagespeed_performance",
  "pagespeed_seo",
  "pagespeed_accessibility",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export type CheckStatus = "pass" | "warn" | "fail" | "na";

export interface AuditCheck {
  id: CheckId;
  status: CheckStatus;
  /** Naměřená hodnota nebo důvod (krátký text), null = bez hodnoty */
  value: string | null;
}

/** Skóre Lighthouse 0–100 (mobilní zobrazení). */
export interface PageSpeedResult {
  performance: number;
  seo: number;
  accessibility: number;
}

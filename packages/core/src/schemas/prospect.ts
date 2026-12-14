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

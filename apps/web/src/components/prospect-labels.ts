import type { BusinessCategory, BusinessStatus } from "@gig-radar/core/schemas";

// České popisky pro záložku Klienti (sdílí seznam i detail).

export const CATEGORY_LABELS: Record<BusinessCategory, string> = {
  shop: "Obchod",
  food: "Gastro",
  accommodation: "Ubytování",
  beauty: "Krása a péče",
  crafts: "Řemeslo",
  auto: "Auto",
  health: "Zdraví",
  sport: "Sport",
  education: "Vzdělávání",
  office: "Kancelář a služby",
  services: "Služby",
  other: "Ostatní",
};

export const PROSPECT_STATUS_LABELS: Record<BusinessStatus, string> = {
  new: "Čeká na prověření",
  audited: "Prověřeno",
  lead: "Vhodný k oslovení",
  contacted: "Osloveno",
  replied: "Odpověděl",
  won: "Zakázka",
  not_interested: "Nemá zájem",
  ignored: "Skryto",
};

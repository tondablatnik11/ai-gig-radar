import type {
  BusinessCategory,
  BusinessStatus,
  CheckId,
  CheckStatus,
  FitTag,
} from "@gig-radar/core/schemas";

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

/** Co každá kontrola auditu zjišťuje (popisek v detailu podniku). */
export const CHECK_LABELS: Record<CheckId, string> = {
  reachable: "Web je dostupný",
  https: "Zabezpečené spojení (HTTPS)",
  http_redirect: "Přesměrování z http na https",
  viewport: "Přizpůsobení mobilu",
  copyright_year: "Aktuálnost (rok v patičce)",
  generator: "Redakční systém",
  legacy_tech: "Zastaralá technika",
  opening_hours: "Otevírací doba",
  contact_phone: "Telefon",
  contact_email: "E-mail",
  address: "Adresa",
  booking: "Online rezervace / objednávka",
  menu_or_prices: "Menu nebo ceník",
  title: "Titulek stránky",
  meta_description: "Popis pro vyhledávače",
  open_graph: "Náhled při sdílení",
  structured_data: "Strukturovaná data",
  social_links: "Odkazy na sociální sítě",
  pagespeed_performance: "Rychlost na mobilu (PageSpeed)",
  pagespeed_seo: "SEO (PageSpeed)",
  pagespeed_accessibility: "Přístupnost (PageSpeed)",
};

export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = {
  pass: "v pořádku",
  warn: "ke zlepšení",
  fail: "chyba",
  na: "nelze posoudit",
};

/** Nedostatek, na který balíček služeb odpovídá. */
export const FIT_TAG_LABELS: Record<FitTag, string> = {
  no_website: "nemá web",
  outdated_website: "zastaralý web",
  no_mobile: "web není pro mobil",
  slow_website: "pomalý web",
  missing_booking: "chybí online rezervace",
  weak_seo: "slabé SEO",
  no_social: "nemá sociální sítě",
  weak_social: "slabé sociální sítě",
};

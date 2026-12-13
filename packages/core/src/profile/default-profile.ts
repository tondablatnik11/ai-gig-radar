import type { ProfileData } from "../schemas/profile";

/**
 * Výchozí profil pro první spuštění. Sazby a kurzy jsou ZÁSTUPNÉ hodnoty –
 * skutečné hodnoty si uživatel nastaví ve stránce Profil (uloží se jako nová verze v DB).
 * Do repa (veřejného) se nikdy nedostanou reálné sazby.
 */
export const DEFAULT_PROFILE: ProfileData = {
  skills: [
    {
      id: "texty",
      label: "Texty, copywriting, překlady, SEO články",
      categories: ["copywriting", "translation", "seo"],
      tools: ["llm"],
    },
    {
      id: "weby",
      label: "Weby, landing pages, jednoduché webové aplikace a skripty",
      categories: ["web", "app", "scripting"],
      tools: ["coding", "llm"],
    },
    {
      id: "grafika",
      label: "Grafika, loga, bannery, úprava fotek, produktové vizuály",
      categories: ["graphics", "photo"],
      tools: ["image"],
    },
    {
      id: "video",
      label: "Videa, dabing, titulky, střih",
      categories: ["video", "audio"],
      tools: ["video", "audio"],
    },
    {
      id: "data",
      label: "Analýza dat, tabulky, automatizace procesů (Make/Zapier/Python), Power BI",
      categories: ["data", "automation", "bi", "scripting"],
      tools: ["automation", "data", "coding"],
    },
    {
      id: "vyzkum",
      label: "Výzkum trhu, rešerše, prezentace",
      categories: ["research", "presentation"],
      tools: ["llm"],
    },
  ],
  tools: [
    { name: "Claude", category: "llm" },
    { name: "ChatGPT", category: "llm" },
    { name: "Claude Code", category: "coding" },
    { name: "Cursor", category: "coding" },
    { name: "Midjourney", category: "image" },
    { name: "ElevenLabs", category: "audio" },
    { name: "Make", category: "automation" },
    { name: "Python", category: "data" },
    { name: "Power BI", category: "data" },
  ],
  economics: {
    minHourlyRateCzk: 500,
    targetHourlyRateCzk: 900,
    fxRates: { CZK: 1, EUR: 25, USD: 23 },
    fxUpdatedAt: "2026-12-13",
  },
  capacity: {
    hoursPerWeek: 20,
  },
  exclusions: {
    keywords: [
      "cold calling",
      "telefonování",
      "on-site",
      "na místě",
      "adult",
      "bakalářská práce",
      "diplomová práce",
      "seminární práce",
    ],
    categories: [],
  },
  languages: [
    { code: "cs", level: "native" },
    { code: "en", level: "C1" },
  ],
  priorityWeights: {
    feasibility: 0.4,
    attractiveness: 0.3,
    freshness: 0.2,
    risk: 0.1,
    competition: 0.1,
  },
};

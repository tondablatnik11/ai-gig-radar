import type { ProfileData, ServicePackage, Signature } from "../../schemas/profile";
import type { AuditCheck, PageSpeedResult } from "../../schemas/prospect";
import {
  detectPromptInjection,
  inputHash,
  loadPrompt,
  neutralizeTags,
  renderTemplate,
} from "../prompt";
import { ProspectOutputSchema, type ProspectOutput, type ProspectVerdict } from "./schema";

export * from "./schema";

/** Název agenta v config/agents.json, agent_runs a llm_calls. */
export const PROSPECT_AGENT = "prospect";

/** Strop skóre, když web podniku obsahuje pokus o prompt injection. */
export const PROSPECT_INJECTION_CAP = 30;

/**
 * Strop skóre, když web nebyl dostupný z nejasné příčiny (síťová chyba, 5xx, 403): může jít
 * o chvilkový výpadek nebo blokaci našeho požadavku. Zaniklá doména, neplatný certifikát
 * a 404 jsou skutečné nedostatky a strop nemají.
 */
export const PROSPECT_UNCLEAR_REACH_CAP = 60;

function unclearReachability(checks: AuditCheck[]): boolean {
  const reachable = checks.find((check) => check.id === "reachable");
  if (reachable?.status !== "fail") return false;
  const value = reachable.value ?? "";
  if (/doména neexistuje|certifikát|HTTP 404|přesměrovává na/.test(value)) return false;
  return true;
}

/** Kolik znaků výtahu webu jde do promptu. */
const EXCERPT_LIMIT = 3000;

export interface ProspectInput {
  business: { name: string; category: string; municipality: string | null };
  kind: "website" | "no_website";
  checks: AuditCheck[];
  pagespeed: PageSpeedResult | null;
  excerpt: string | null;
}

export interface ProspectPrompt {
  system: string;
  prompt: string;
  promptVersion: string;
  inputHash: string;
}

const BILLING_LABELS = { one_time: "jednorázově", monthly: "měsíčně" } as const;

function renderPackages(packages: ServicePackage[]): string {
  if (packages.length === 0) return "(žádné balíčky – package_ids nech prázdné a ceny null)";
  return packages
    .map(
      (item) =>
        `- id "${item.id}": ${item.label}, ${item.priceMinCzk}–${item.priceMaxCzk} Kč ${BILLING_LABELS[item.billing]}. ${item.description} Hodí se, když: ${item.fitsFor.join(", ")}.`,
    )
    .join("\n");
}

/** Statická část (instrukce + balíčky) do system, podnik a audit do user zprávy. */
export function buildProspectPrompt(input: ProspectInput, profile: ProfileData): ProspectPrompt {
  const template = loadPrompt(PROSPECT_AGENT);
  const system = renderTemplate(template.body, {
    PACKAGES: renderPackages(profile.outreach.packages),
  });
  const checks = input.checks.map(
    (check) =>
      `- ${check.id}: ${check.status}${check.value ? ` (${neutralizeTags(check.value)})` : ""}`,
  );
  const pagespeed = input.pagespeed
    ? `výkon ${input.pagespeed.performance}, SEO ${input.pagespeed.seo}, přístupnost ${input.pagespeed.accessibility}`
    : "neměřeno";
  const prompt = [
    "<audit_facts>",
    `Podnik: ${neutralizeTags(input.business.name)}`,
    `Obor: ${input.business.category}`,
    `Obec: ${input.business.municipality ?? "neuvedeno"}`,
    `Web: ${input.kind === "no_website" ? "vlastní web nebyl nalezen" : "ano"}`,
    `PageSpeed (mobil): ${pagespeed}`,
    "Kontroly:",
    ...(checks.length > 0 ? checks : ["- (žádné)"]),
    "</audit_facts>",
    "<website_excerpt>",
    neutralizeTags((input.excerpt ?? "").slice(0, EXCERPT_LIMIT)),
    "</website_excerpt>",
    "",
    "Vrať JSON objekt pro tento podnik.",
  ].join("\n");
  return {
    system,
    prompt,
    promptVersion: template.promptVersion,
    inputHash: inputHash([template.promptVersion, system, prompt]),
  };
}

export const prospectVerdict = (score: number): ProspectVerdict =>
  score >= 70 ? "strong" : score >= 40 ? "maybe" : "skip";

export interface FinalProspect extends ProspectOutput {
  verdict: ProspectVerdict;
  injection_detected: boolean;
  /** Kolik zjištění kód zahodil (neodkazovala na fail/warn kontrolu) */
  dropped_findings: number;
}

export interface FinalizeContext {
  checks: AuditCheck[];
  packages: ServicePackage[];
  signature: Signature;
  excerpt: string | null;
}

/** Podpis z vyplněných polí (prázdný řetězec, když není nic vyplněno). */
function renderSignature(signature: Signature): string {
  return [
    signature.name,
    signature.phone ? `Telefon: ${signature.phone}` : "",
    signature.email ? `E-mail: ${signature.email}` : "",
    signature.portfolioUrl ? `Ukázky práce: ${signature.portfolioUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Odstraní hranaté zástupné texty ([jméno], [telefon]) a uklidí mezery. */
function stripPlaceholders(text: string): string {
  return text
    .replace(/\[[^\]\n]{0,60}\]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * Úprava výstupu modelu v kódu: zjištění jen s podkladem v auditu, existující balíčky,
 * cena v jejich rozpětí, zpráva bez zástupných textů a s podpisem, strop při injection.
 */
export function finalizeProspect(output: ProspectOutput, ctx: FinalizeContext): FinalProspect {
  const problemIds = new Set(
    ctx.checks
      .filter((check) => check.status === "fail" || check.status === "warn")
      .map((check) => check.id as string),
  );
  const findings = output.findings.filter((finding) => problemIds.has(finding.check_id));

  const byId = new Map(ctx.packages.map((item) => [item.id, item]));
  const chosen = [...new Set(output.offer.package_ids)]
    .map((id) => byId.get(id))
    .filter((item): item is ServicePackage => item !== undefined);
  const rangeMin = chosen.reduce((sum, item) => sum + item.priceMinCzk, 0);
  const rangeMax = chosen.reduce((sum, item) => sum + item.priceMaxCzk, 0);
  const priceMin =
    chosen.length === 0 ? null : clamp(output.offer.price_min_czk ?? rangeMin, rangeMin, rangeMax);
  const priceMax =
    chosen.length === 0
      ? null
      : clamp(output.offer.price_max_czk ?? rangeMax, priceMin ?? rangeMin, rangeMax);

  const signature = renderSignature(ctx.signature);
  const body = stripPlaceholders(output.message.body);

  const injection = detectPromptInjection(ctx.excerpt ?? "");
  let score = output.opportunity_score;
  if (unclearReachability(ctx.checks)) score = Math.min(score, PROSPECT_UNCLEAR_REACH_CAP);
  if (injection) score = Math.min(score, PROSPECT_INJECTION_CAP);

  return {
    ...output,
    opportunity_score: score,
    findings,
    offer: {
      ...output.offer,
      package_ids: chosen.map((item) => item.id),
      price_min_czk: priceMin,
      price_max_czk: priceMax,
    },
    message: {
      subject: stripPlaceholders(output.message.subject),
      body: signature ? `${body}\n\n${signature}` : body,
    },
    verdict: prospectVerdict(score),
    injection_detected: injection,
    dropped_findings: output.findings.length - findings.length,
  };
}

export { ProspectOutputSchema };

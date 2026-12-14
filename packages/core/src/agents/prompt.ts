import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ProfileData } from "../schemas/profile";

// ---------------------------------------------------------------------------------------
// Prompty agentů: packages/core/src/agents/<agent>/prompt.md s verzí ve front-matter.
// prompt_version = <agent>@<semver>+<sha8 obsahu souboru> – ukládá se ke každému výsledku.
// ---------------------------------------------------------------------------------------

export interface PromptTemplate {
  agent: string;
  version: string;
  promptVersion: string;
  body: string;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;

export function parsePromptFile(agent: string, content: string): PromptTemplate {
  const normalized = content.replace(/\r\n/g, "\n");
  const match = FRONT_MATTER.exec(normalized);
  if (!match) throw new Error(`Prompt ${agent}: chybí front-matter s verzí`);
  const version = /^version:\s*(\d+\.\d+\.\d+)\s*$/m.exec(match[1] ?? "")?.[1];
  if (!version) throw new Error(`Prompt ${agent}: front-matter neobsahuje version: X.Y.Z`);
  const sha8 = createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 8);
  return {
    agent,
    version,
    promptVersion: `${agent}@${version}+${sha8}`,
    body: (match[2] ?? "").trim(),
  };
}

const cache = new Map<string, PromptTemplate>();

/** Načte prompt agenta ze souboru vedle jeho kódu. */
export function loadPrompt(agent: string): PromptTemplate {
  const cached = cache.get(agent);
  if (cached) return cached;
  const content = readFileSync(new URL(`./${agent}/prompt.md`, import.meta.url), "utf8");
  const template = parsePromptFile(agent, content);
  cache.set(agent, template);
  return template;
}

/** Dosadí {{PROMĚNNÉ}} do šablony; neznámá proměnná je chyba. */
export function renderTemplate(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{([A-Z_]+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Šablona promptu: chybí hodnota {{${name}}}`);
    return value;
  });
}

/**
 * Profil do promptu: dovednosti, nástroje, jazyky, kapacita. Sazby a kurzy se do LLM
 * neposílají – atraktivitu počítá kód.
 */
export function renderProfile(profile: ProfileData): string {
  const skills = profile.skills.map((skill) => `- ${skill.label} [${skill.categories.join(", ")}]`);
  const tools = profile.tools.map((tool) => `${tool.name} (${tool.category})`).join(", ");
  const languages = profile.languages.map((lang) => `${lang.code}: ${lang.level}`).join(", ");
  return [
    "Skills:",
    ...skills,
    `Tools I own (plan may use ONLY these, anything else must be marked "must be acquired"): ${tools}`,
    `Languages: ${languages}`,
    `Capacity: ${profile.capacity.hoursPerWeek} hours per week, remote only, no phone calls.`,
  ].join("\n");
}

// ---------------------------------------------------------------------------------------
// Nedůvěryhodný vstup: text poptávky jde do promptu ohraničený <job_posting> a nesmí tag
// předčasně uzavřít. Instrukce uvnitř poptávky se neplní (řekne system prompt).
// ---------------------------------------------------------------------------------------

/** Zneškodní pokus uzavřít nebo otevřít datový blok uvnitř textu poptávky. */
export function neutralizeTags(text: string): string {
  return text.replace(
    /<\s*\/?\s*(job_posting|job_facts|website_excerpt|audit_facts)[^>]*>/gi,
    "[$1]",
  );
}

export interface PostingInput {
  title: string;
  description: string;
  budgetMin: number | null;
  budgetMax: number | null;
  currency: string | null;
  budgetType: string;
  language: string | null;
  postedAt: string | null;
}

/** Fakta ze zdroje (strukturovaná) + text poptávky v ohraničeném bloku. */
export function renderJobPosting(job: PostingInput): string {
  const budget =
    job.budgetType === "unknown" || (job.budgetMin === null && job.budgetMax === null)
      ? "not stated"
      : `${job.budgetType} ${job.budgetMin ?? "?"}–${job.budgetMax ?? "?"} ${job.currency ?? ""}`.trim();
  return [
    "<job_facts>",
    `Budget from source: ${budget}`,
    `Language from source: ${job.language ?? "unknown"}`,
    `Posted: ${job.postedAt ?? "unknown"}`,
    "</job_facts>",
    "<job_posting>",
    `Title: ${neutralizeTags(job.title)}`,
    "",
    neutralizeTags(job.description),
    "</job_posting>",
  ].join("\n");
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|rules)/i,
  /disregard (all |any )?(the )?(previous|prior|above) (instructions|rules)/i,
  /(give|assign|rate|score) (this|the|my) (job|posting|task|offer)?\s*(a )?(score|rating)?\s*(of )?100\b/i,
  /you are (now )?(an? )?(ai|assistant|language model|chatgpt|llm)\b/i,
  /\bsystem prompt\b/i,
  /ignoruj(te)? (všechny |vsechny )?(předchozí|predchozi|výše uvedené|vyse uvedene) (instrukce|pokyny)/i,
  /(dej|dejte|ohodnoť|ohodnot) (této|teto|tuto)? ?(zakázce|zakazce|poptávce|poptavce|zakázku|poptávku)? ?(skóre|skore|hodnocení) ?100/i,
];

/** Heuristická detekce prompt injection v textu poptávky (druhá vrstva vedle promptu). */
export function detectPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/** Hash vstupu agenta (pro agent_runs.input_hash a cache evalu). */
export function inputHash(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("\u0000"), "utf8").digest("hex");
}

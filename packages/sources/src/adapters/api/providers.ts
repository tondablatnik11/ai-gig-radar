import { htmlToText } from "../html/text";

// ---------------------------------------------------------------------------------------
// Parsery veřejných API portálů (typ zdroje "api"). Každý parser převede JSON odpověď
// na položky ApiJob – už ve tvaru kandidáta NormalizedJob (validuje volající).
// Jen oficiální, veřejně dokumentované endpointy bez přihlášení.
// ---------------------------------------------------------------------------------------

export interface ApiJob {
  externalId: string;
  url: string | null;
  title: string;
  description: string;
  budgetMin: number | null;
  budgetMax: number | null;
  currency: string | null;
  budgetType: "fixed" | "hourly" | "unknown";
  language: string | null;
  postedAt: string | null;
  bidsCount: number | null;
  raw: Record<string, unknown>;
}

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isoFromEpoch(value: unknown): string | null {
  const seconds = num(value);
  return seconds ? new Date(seconds * 1000).toISOString() : null;
}

function isoFromString(value: unknown): string | null {
  const text = str(value);
  if (!text) return null;
  // Čas bez zóny (např. z GitHubu výjimečně) bereme jako UTC
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function clip(text: string, max = 20_000): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Rozpočet min/max tak, aby max >= min (validace NormalizedJob). */
function budgetPair(min: number | null, max: number | null): [number | null, number | null] {
  if (min !== null && max !== null && max < min) return [max, min];
  return [min, max];
}

// --- Freelancer.com: /api/projects/0.1/projects/active ---------------------------------

export function parseFreelancerProjects(json: unknown): ApiJob[] {
  const projects = asArray(asRecord(asRecord(json).result).projects);
  return projects.flatMap((item) => {
    const project = asRecord(item);
    const id = num(project.id);
    const title = str(project.title);
    if (!id || !title) return [];
    const budget = asRecord(project.budget);
    const currency = str(asRecord(project.currency).code);
    const [min, max] = budgetPair(num(budget.minimum), num(budget.maximum));
    const type =
      project.type === "hourly" ? "hourly" : project.type === "fixed" ? "fixed" : "unknown";
    const seoUrl = str(project.seo_url);
    const skills = asArray(project.jobs)
      .map((job) => str(asRecord(job).name))
      .filter((name): name is string => name !== null);
    const language = str(project.language);
    return [
      {
        externalId: `freelancer-${id}`,
        url: seoUrl ? `https://www.freelancer.com/projects/${seoUrl}` : null,
        title,
        description: clip(str(project.description) ?? str(project.preview_description) ?? ""),
        budgetMin: currency ? min : null,
        budgetMax: currency ? max : null,
        currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
        budgetType: type,
        language: language && /^[a-z]{2}$/.test(language) ? language : null,
        postedAt: isoFromEpoch(project.time_submitted ?? project.submitdate),
        bidsCount: num(asRecord(project.bid_stats).bid_count),
        raw: {
          portal: "freelancer",
          skills,
          bidAverage: num(asRecord(project.bid_stats).bid_avg),
          featured: project.featured === true,
          urgent: project.urgent === true,
        },
      },
    ];
  });
}

// --- Himalayas: /jobs/api (jen Contractor) ---------------------------------------------

export function parseHimalayasJobs(json: unknown, employmentTypes: string[]): ApiJob[] {
  return asArray(asRecord(json).jobs).flatMap((item) => {
    const job = asRecord(item);
    const guid = str(job.guid) ?? str(job.applicationLink);
    const title = str(job.title);
    const employment = str(job.employmentType);
    if (!guid || !title || !employment || !employmentTypes.includes(employment)) return [];
    const currency = str(job.currency);
    const [min, max] = budgetPair(num(job.minSalary), num(job.maxSalary));
    const hourly = job.salaryPeriod === "hourly";
    const slug = guid.replace(/^https?:\/\/[^/]+/, "").replace(/[^a-zA-Z0-9/_-]/g, "");
    return [
      {
        externalId: `himalayas-${slug}`.slice(0, 500),
        url: str(job.applicationLink) ?? guid,
        title,
        description: clip(htmlToText(str(job.description) ?? str(job.excerpt) ?? "")),
        // Roční mzdu nepřevádíme na rozpočet zakázky – jen hodinovou sazbu
        budgetMin: hourly && currency ? min : null,
        budgetMax: hourly && currency ? max : null,
        currency: hourly && currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
        budgetType: hourly ? ("hourly" as const) : ("unknown" as const),
        language: "en",
        postedAt: isoFromEpoch(job.pubDate),
        bidsCount: null,
        raw: {
          portal: "himalayas",
          company: str(job.companyName),
          employmentType: employment,
          locations: asArray(job.locationRestrictions),
          categories: asArray(job.categories).slice(0, 10),
        },
      },
    ];
  });
}

// --- Algora bounties přes GitHub Search API (label „💎 Bounty“) ------------------------

/** Částka bounty z labelu („$500“, „💎 $1,000“) nebo z textu issue („$250 bounty“). */
export function parseBountyAmount(labels: string[], body: string): number | null {
  for (const label of labels) {
    const match = /\$\s?([\d,]+)/.exec(label);
    if (match?.[1]) return Number(match[1].replace(/,/g, ""));
  }
  const fromBody = /\$\s?([\d,]{2,7})(?:\s*(?:USD|bounty))/i.exec(body);
  return fromBody?.[1] ? Number(fromBody[1].replace(/,/g, "")) : null;
}

export function parseGithubBounties(json: unknown): ApiJob[] {
  return asArray(asRecord(json).items).flatMap((item) => {
    const issue = asRecord(item);
    const id = num(issue.id);
    const title = str(issue.title);
    const url = str(issue.html_url);
    if (!id || !title || !url || issue.pull_request) return [];
    const labels = asArray(issue.labels)
      .map((label) => str(asRecord(label).name))
      .filter((name): name is string => name !== null);
    const body = str(issue.body) ?? "";
    const amount = parseBountyAmount(labels, body);
    const repo = /github\.com\/([^/]+\/[^/]+)\//.exec(url)?.[1] ?? null;
    return [
      {
        externalId: `algora-gh-${id}`,
        url,
        title: repo ? `${title} (${repo})` : title,
        description: clip(body),
        budgetMin: amount,
        budgetMax: amount,
        currency: amount !== null ? "USD" : null,
        budgetType: amount !== null ? ("fixed" as const) : ("unknown" as const),
        language: "en",
        postedAt: isoFromString(issue.created_at),
        bidsCount: num(issue.comments),
        raw: { portal: "algora", repo, labels },
      },
    ];
  });
}

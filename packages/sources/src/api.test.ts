import { createLogger } from "@gig-radar/core/logger";
import { describe, expect, it } from "vitest";
import { createApiAdapter } from "./adapters/api";
import {
  parseBountyAmount,
  parseFreelancerProjects,
  parseGithubBounties,
  parseHimalayasJobs,
} from "./adapters/api/providers";

// Syntetické odpovědi API (repo je veřejné – žádné skutečné poptávky).

const logger = createLogger("test", { level: "silent" });
const NOW = new Date("2026-12-14T10:00:00Z");
const epoch = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

const freelancerJson = {
  status: "success",
  result: {
    projects: [
      {
        id: 101,
        title: "Automatizace e-mailů pomocí AI",
        seo_url: "ai/automatizace-emailu",
        currency: { code: "USD" },
        description: "Popis projektu",
        type: "fixed",
        budget: { minimum: 250, maximum: 750 },
        bid_stats: { bid_count: 12, bid_avg: 400 },
        jobs: [{ name: "Python" }, { name: "OpenAI" }],
        language: "en",
        time_submitted: epoch("2026-12-14T08:00:00Z"),
      },
      {
        id: 102,
        title: "Starý projekt",
        seo_url: "x/stary",
        currency: { code: "EUR" },
        type: "hourly",
        budget: { minimum: 30, maximum: 20 },
        time_submitted: epoch("2026-12-01T08:00:00Z"),
      },
      { id: 0, title: "" },
    ],
  },
};

describe("parsery API portálů", () => {
  it("Freelancer: rozpočet, URL, typ, přehozené min/max", () => {
    const jobs = parseFreelancerProjects(freelancerJson);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      externalId: "freelancer-101",
      url: "https://www.freelancer.com/projects/ai/automatizace-emailu",
      budgetMin: 250,
      budgetMax: 750,
      currency: "USD",
      budgetType: "fixed",
      bidsCount: 12,
      postedAt: "2026-12-14T08:00:00.000Z",
      raw: { portal: "freelancer", skills: ["Python", "OpenAI"] },
    });
    expect(jobs[1]).toMatchObject({ budgetMin: 20, budgetMax: 30, budgetType: "hourly" });
  });

  it("Himalayas: jen Contractor, roční mzda se nepočítá jako rozpočet", () => {
    const jobs = parseHimalayasJobs(
      {
        jobs: [
          {
            title: "AI consultant",
            guid: "https://himalayas.app/companies/a/jobs/ai-consultant",
            employmentType: "Contractor",
            minSalary: 50000,
            maxSalary: 80000,
            salaryPeriod: "annual",
            currency: "USD",
            pubDate: String(epoch("2026-12-13T10:00:00Z")),
          },
          { title: "FT", guid: "g2", employmentType: "Full Time" },
        ],
      },
      ["Contractor"],
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ budgetMin: null, currency: null, budgetType: "unknown" });
  });

  it("Algora: částka bounty z labelu nebo textu, PR se přeskakují", () => {
    expect(parseBountyAmount(["💎 Bounty", "$1,500"], "")).toBe(1500);
    expect(parseBountyAmount(["💎 Bounty"], "## 💎 $250 bounty")).toBe(250);
    expect(parseBountyAmount([], "bez částky")).toBeNull();
    const jobs = parseGithubBounties({
      items: [
        {
          id: 7,
          title: "Add export",
          html_url: "https://github.com/acme/tool/issues/7",
          labels: [{ name: "💎 Bounty" }, { name: "$300" }],
          body: "Popis",
          created_at: "2026-12-12T10:00:00Z",
          comments: 3,
        },
        { id: 8, title: "PR", html_url: "https://github.com/a/b/pull/8", pull_request: {} },
      ],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      title: "Add export (acme/tool)",
      budgetMin: 300,
      currency: "USD",
      budgetType: "fixed",
    });
  });
});

describe("API adaptér", () => {
  const source = (config: Record<string, unknown>, httpCache: Record<string, unknown> = {}) => ({
    slug: "freelancer",
    config,
    httpCache,
  });

  it("filtruje stáří a viděné, omezí maxNew a uloží seen", async () => {
    const urls: string[] = [];
    const adapter = createApiAdapter({
      createClient: () => ({
        get: async (url: string) => {
          urls.push(url);
          return {
            status: 200,
            text: JSON.stringify(freelancerJson),
            etag: null,
            lastModified: null,
            notModified: false,
            url,
          };
        },
      }),
    });
    const result = await adapter.fetch({
      source: source({ provider: "freelancer", queries: ["AI", "Python"], maxAgeHours: 48 }),
      logger,
      now: NOW,
    });
    expect(urls).toHaveLength(2);
    expect(result.items.map((item) => item.externalId)).toEqual(["freelancer-101"]);
    expect(result.httpCache?.seen).toEqual(["freelancer-101"]);

    const again = await adapter.fetch({
      source: source({ provider: "freelancer", queries: ["AI"] }, { seen: ["freelancer-101"] }),
      logger,
      now: NOW,
    });
    expect(again.items).toHaveLength(0);
  });

  it("respektuje minIntervalHours", async () => {
    const adapter = createApiAdapter({
      createClient: () => ({
        get: async () => {
          throw new Error("nemělo se volat");
        },
      }),
    });
    const result = await adapter.fetch({
      source: source(
        { provider: "himalayas", minIntervalHours: 6 },
        { lastFetchedAt: "2026-12-14T07:00:00Z" },
      ),
      logger,
      now: NOW,
    });
    expect(result).toEqual({ items: [], notModified: true });
  });
});

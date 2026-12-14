import { createLogger } from "@gig-radar/core/logger";
import { NormalizedJobSchema } from "@gig-radar/core/schemas";
import { describe, expect, it } from "vitest";
import { createHtmlAdapter } from "./index";
import {
  extractJsonObject,
  parseCzechDate,
  parseEpoptavkaDetail,
  parseEpoptavkaListing,
  parsePeoplePerHourListing,
} from "./portals";

// Syntetické fixtures se strukturou ePoptávky a PeoplePerHour (ne kopie reálných poptávek).

const epItem = (id: string, slug: string, title: string, date: string) => `
<div class="flex"><div class="p-6 pl-2 flex-1">
 <a class="hover:underline" href="https://poptavky.epoptavka.cz/poptavka/${id}-${slug}">
  <h4 class="font-display font-bold text-xl leading-snug"> <span class="block lg:inline mr-2"> ${title} </span> </h4>
 </a>
 <ul class="flex flex-wrap items-center mt-2 text-sm">
  <li class="mr-4"><i class="far opacity-50 fa-calendar"></i> ${date} </li>
  <li class="mr-4"><i class="far opacity-50 fa-map-marker-alt"></i> <a href="https://poptavky.epoptavka.cz/praha" class="hover:underline"> Praha </a> </li>
  <li class="mr-4"><i class="far opacity-50 fa-folder-open"></i> <a href="https://poptavky.epoptavka.cz/it-software" class="hover:underline"> IT software </a> </li>
 </ul>
</div></div>`;

const EP_LISTING = `<html><head>
<script type="application/ld+json">{"@type":"ItemList","itemListElement":[{"@type":"ListItem","url":"https://poptavky.epoptavka.cz/poptavka/5000001-poptavam-tvorbu-webu"}]}</script>
</head><body>
${epItem("5000001", "poptavam-tvorbu-webu", "Poptávám: tvorbu webu pro kavárnu", "10. 12. 2026")}
${epItem("5000002", "poptavam-automatizaci-faktur", "Poptávám: automatizaci faktur", "1. 12. 2026")}
${epItem("4000001", "poptavam-stary-eshop", "Poptávám: starý e-shop", "2. 9. 2026")}
${epItem("5000001", "poptavam-tvorbu-webu", "Duplicitní odkaz", "10. 12. 2026")}
</body></html>`;

const EP_DETAIL = `<html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Demand","name":"Poptávám: tvorbu webu pro kavárnu","description":"Poptávám: tvorbu webu\\r\\n\\r\\nPopis:\\r\\n- web s menu a rezervacemi\\r\\n- termín do konce ledna"}</script>
<script type="application/ld+json">{ rozbitý blok </script>
</head><body>
<div class="px-6 py-2"> <div class="text-gray-600"><i class="far fa-coins mr-1 opacity-50"></i> Předpokládaná hodnota</div> <div class="mt-2 font-bold">Do 50 tisíc Kč</div> </div>
</body></html>`;

const pphProject = (id: number, posted: string, extra: Record<string, unknown> = {}) => ({
  id: String(id),
  type: "projects",
  attributes: {
    proj_id: id,
    title: `Build an n8n workflow ${id}`,
    proj_desc: "We need an automation that copies leads from forms to our CRM.\n\nThanks",
    budget: 300,
    currency: "GBP",
    project_type: "fixed_price",
    posted_dt: posted,
    expiry_dt: "2027-01-10 09:00:00",
    url: `https://www.peopleperhour.com/freelance-jobs/technology-programming/other/build-an-n8n-workflow-${id}`,
    item_type: "job",
    item_state: "open",
    proposalCount: 12,
    location_type: "remote",
    isPreFundedJob: true,
    category: { cate_name: "Technology & Programming" },
    sub_category: { subcate_name: "Other" },
    ...extra,
  },
});

const PPH_PAGE = (projects: ReturnType<typeof pphProject>[]) => `<html><body>
<script>window.PPHReact={};
    window.PPHReact.initialState=${JSON.stringify({
      entities: {
        projects: Object.fromEntries(projects.map((project) => [project.id, project])),
      },
      note: "závorka } v řetězci nevadí",
    })};
    window.PPHReact.other={"a":1};</script></body></html>`;

describe("ePoptávka parser", () => {
  it("výpis: položky bez duplicit, datum, kraj, kategorie, titulek bez „Poptávám:“", () => {
    const items = parseEpoptavkaListing(EP_LISTING);
    expect(items.map((item) => item.id)).toEqual(["5000001", "5000002", "4000001"]);
    expect(items[0]).toMatchObject({
      url: "https://poptavky.epoptavka.cz/poptavka/5000001-poptavam-tvorbu-webu",
      title: "Tvorbu webu pro kavárnu",
      postedAt: "2026-12-10T12:00:00.000Z",
      meta: { region: "Praha", category: "IT software" },
      job: null,
    });
    expect(parseCzechDate("bez data")).toBeNull();
  });

  it("detail: popis z JSON-LD, rozpočet z „Předpokládaná hodnota“", () => {
    const [item] = parseEpoptavkaListing(EP_LISTING);
    const job = parseEpoptavkaDetail(EP_DETAIL, item!);
    expect(job).toMatchObject({
      externalId: "epoptavka-5000001",
      title: "Tvorbu webu pro kavárnu",
      description:
        "Poptávám: tvorbu webu\n\nPopis:\n- web s menu a rezervacemi\n- termín do konce ledna",
      budgetMin: null,
      budgetMax: 50000,
      currency: "CZK",
      language: "cs",
      raw: { portal: "epoptavka", budgetText: "Do 50 tisíc Kč", region: "Praha" },
    });
    expect(parseEpoptavkaDetail("<html></html>", item!)).toBeNull();
  });
});

describe("PeoplePerHour parser", () => {
  it("projekty z vloženého JSON stavu stránky; jen otevřené zakázky", () => {
    const html = PPH_PAGE([
      pphProject(101, "2026-12-12 08:00:00"),
      pphProject(102, "2026-12-11 08:00:00", { project_type: "hourly", budget: 25 }),
      pphProject(103, "2026-12-11 08:00:00", { item_state: "closed" }),
      pphProject(104, "2026-12-11 08:00:00", { budget: 0 }),
    ]);
    const items = parsePeoplePerHourListing(html);
    expect(items.map((item) => item.id)).toEqual(["101", "102", "104"]);
    expect(items[0]?.job).toMatchObject({
      externalId: "pph-101",
      budgetMin: 300,
      budgetMax: 300,
      currency: "GBP",
      budgetType: "fixed",
      language: "en",
      postedAt: "2026-12-12T08:00:00.000Z",
      bidsCount: 12,
    });
    expect(items[1]?.job).toMatchObject({ budgetType: "hourly", budgetMax: 25 });
    // Nulový rozpočet = neznámý
    expect(items[2]?.job).toMatchObject({ budgetMin: null, budgetMax: null, currency: null });
    expect(parsePeoplePerHourListing("<html></html>")).toEqual([]);
  });

  it("párová závorka respektuje řetězce a escapování", () => {
    const text = 'x={"a":"}\\"{","b":{"c":1}};y={}';
    expect(extractJsonObject(text, 2)).toEqual({ a: '}"{', b: { c: 1 } });
    expect(extractJsonObject(text, 0)).toBeNull();
  });
});

describe("HTML adaptér (portály)", () => {
  const logger = createLogger("test", { level: "silent" });
  const now = new Date("2026-12-13T12:00:00Z");
  const fakeClient = (pages: Record<string, string>, requested: string[]) => () => ({
    get: async (url: string) => {
      requested.push(url);
      const text = pages[url];
      if (text === undefined) throw new Error(`HTTP 404 pro ${url}`);
      return { status: 200, url, text, etag: null, lastModified: null, notModified: false };
    },
  });

  it("ePoptávka: detail jen u nových a čerstvých poptávek, výsledek projde schématem", async () => {
    const requested: string[] = [];
    const adapter = createHtmlAdapter({
      createClient: fakeClient(
        {
          "https://poptavky.epoptavka.cz/it-software": EP_LISTING,
          "https://poptavky.epoptavka.cz/poptavka/5000001-poptavam-tvorbu-webu": EP_DETAIL,
        },
        requested,
      ),
    });
    const result = await adapter.fetch({
      source: {
        slug: "epoptavka",
        config: { parser: "epoptavka", maxAgeDays: 21 },
        httpCache: { seen: ["5000002"] },
      },
      logger,
      now,
    });
    // 5000002 už známe, 4000001 je starší než 21 dní → detail jen u 5000001
    expect(requested).toEqual([
      "https://poptavky.epoptavka.cz/it-software",
      "https://poptavky.epoptavka.cz/poptavka/5000001-poptavam-tvorbu-webu",
    ]);
    expect(result.httpCache?.seen).toEqual(["5000001", "5000002"]);
    const job = NormalizedJobSchema.parse(adapter.normalize(result.items[0]!, { now }));
    expect(job).toMatchObject({ externalId: "epoptavka-5000001", budgetMax: 50000 });
  });

  it("PeoplePerHour: bez detailu, více kategorií i stránek, limit maxNew", async () => {
    const requested: string[] = [];
    const base = "https://www.peopleperhour.com/freelance-jobs";
    const adapter = createHtmlAdapter({
      createClient: fakeClient(
        {
          [`${base}/technology-programming`]: PPH_PAGE([
            pphProject(201, "2026-12-13 08:00:00"),
            pphProject(202, "2026-12-12 08:00:00"),
          ]),
          [`${base}/technology-programming?page=2`]: PPH_PAGE([
            pphProject(203, "2026-12-10 08:00:00"),
          ]),
          [`${base}/artificial-intelligence`]: PPH_PAGE([
            pphProject(201, "2026-12-13 08:00:00"),
            pphProject(204, "2026-10-01 08:00:00"),
          ]),
          [`${base}/artificial-intelligence?page=2`]: PPH_PAGE([]),
        },
        requested,
      ),
    });
    const result = await adapter.fetch({
      source: {
        slug: "peopleperhour",
        config: {
          parser: "peopleperhour",
          listUrls: [`${base}/technology-programming`, `${base}/artificial-intelligence`],
          listPages: 2,
          maxNew: 2,
        },
        httpCache: {},
      },
      logger,
      now,
    });
    expect(requested).toHaveLength(4);
    // 204 je stará, 201 je jen jednou; maxNew 2 → nejnovější 201 a 202, 203 příště
    expect(result.items.map((item) => item.id)).toEqual(["201", "202"]);
    expect(result.httpCache?.seen).toEqual(["201", "202"]);
    const job = NormalizedJobSchema.parse(adapter.normalize(result.items[0]!, { now }));
    expect(job).toMatchObject({ externalId: "pph-201", currency: "GBP" });
  });

  it("nedostupný výpis je chyba zdroje", async () => {
    const adapter = createHtmlAdapter({ createClient: fakeClient({}, []) });
    await expect(
      adapter.fetch({
        source: { slug: "peopleperhour", config: { parser: "peopleperhour" }, httpCache: {} },
        logger,
        now,
      }),
    ).rejects.toThrow("nepodařilo stáhnout");
  });
});

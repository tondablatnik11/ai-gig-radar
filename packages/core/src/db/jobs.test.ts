import { describe, expect, it } from "vitest";
import type { NormalizedJob } from "../schemas/job";
import { findCrossPostDuplicates, planJobUpsert, prepareJob, type HashRow } from "./jobs";

function job(externalId: string, title: string, description = "popis"): NormalizedJob {
  return {
    externalId,
    url: null,
    title,
    description,
    budgetMin: null,
    budgetMax: null,
    currency: null,
    budgetType: "unknown",
    language: "cs",
    postedAt: null,
    bidsCount: null,
    raw: { when: new Date("2026-12-13T00:00:00Z") },
  };
}

describe("prepareJob", () => {
  it("namapuje poptávku na řádek tabulky a spočítá hash", () => {
    const prepared = prepareJob(7, job("x1", "Logo pro kavárnu"));
    expect(prepared.row.source_id).toBe(7);
    expect(prepared.row.external_id).toBe("x1");
    expect(prepared.row.content_hash).toBe(prepared.hash);
    // Date se v raw serializuje na ISO řetězec (JSON round-trip)
    expect(prepared.row.raw).toEqual({ when: "2026-12-13T00:00:00.000Z" });
  });
});

describe("planJobUpsert", () => {
  const a = prepareJob(1, job("a", "Logo"));
  const b = prepareJob(1, job("b", "Překlad"));
  const c = prepareJob(1, job("c", "Video"));

  it("rozdělí na nové, změněné a beze změny", () => {
    const existing = new Map([
      ["a", a.hash],
      ["b", "starý-hash"],
    ]);
    const plan = planJobUpsert([a, b, c], existing);
    expect(plan.toInsert.map((j) => j.externalId)).toEqual(["c"]);
    expect(plan.toUpdate.map((j) => j.externalId)).toEqual(["b"]);
    expect(plan.unchanged).toBe(1);
    expect(plan.repeatedInBatch).toBe(0);
  });

  it("při opakovaném externalId v dávce použije poslední verzi", () => {
    const first = prepareJob(1, job("a", "Logo v1"));
    const second = prepareJob(1, job("a", "Logo v2"));
    const plan = planJobUpsert([first, second], new Map());
    expect(plan.toInsert).toHaveLength(1);
    expect(plan.toInsert[0]?.row.title).toBe("Logo v2");
    expect(plan.repeatedInBatch).toBe(1);
  });

  it("druhý běh se stejnými daty nic nevloží (idempotence)", () => {
    const existing = new Map([a, b, c].map((j) => [j.externalId, j.hash]));
    const plan = planJobUpsert([a, b, c], existing);
    expect(plan.toInsert).toHaveLength(0);
    expect(plan.toUpdate).toHaveLength(0);
    expect(plan.unchanged).toBe(3);
  });
});

describe("findCrossPostDuplicates", () => {
  const rows: HashRow[] = [
    { id: 10, content_hash: "h1", duplicate_of: null },
    { id: 25, content_hash: "h1", duplicate_of: null },
    { id: 30, content_hash: "h2", duplicate_of: 10 },
    { id: 31, content_hash: "h1", duplicate_of: 10 },
  ];

  it("novou poptávku se stejným obsahem navěsí na nejstarší", () => {
    const changes = findCrossPostDuplicates(rows, new Set([25]));
    expect(changes).toEqual([{ id: 25, duplicateOf: 10 }]);
  });

  it("u poptávky, která už unikátní obsah má, zruší staré označení", () => {
    const changes = findCrossPostDuplicates(rows, new Set([30]));
    expect(changes).toEqual([{ id: 30, duplicateOf: null }]);
  });

  it("nemění řádky, které už jsou správně, ani ty mimo aktuální běh", () => {
    expect(findCrossPostDuplicates(rows, new Set([10, 31]))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { createLogger } from "./logger";

function capture() {
  const lines: string[] = [];
  const stream = { write: (line: string) => void lines.push(line) };
  return { lines, stream };
}

describe("createLogger – veřejné logy", () => {
  it("nikdy nevypíše obsah poptávky, promptu, výstupu ani profilu", () => {
    const { lines, stream } = capture();
    const log = createLogger("test", { level: "info" }, stream);
    log.info(
      {
        job_id: 7,
        agent: "triage",
        title: "Tajný titulek",
        description: "Text poptávky",
        prompt: "celý prompt",
        output: { pitch: "nabídka" },
        profile: { economics: { minHourlyRateCzk: 500 } },
        job: { description: "vnořený text", raw: { html: "x" } },
      },
      "LLM volání OK",
    );
    const line = lines.join("");
    for (const secret of [
      "Tajný titulek",
      "Text poptávky",
      "celý prompt",
      "nabídka",
      "500",
      "vnořený text",
    ]) {
      expect(line).not.toContain(secret);
    }
    expect(line).toContain('"job_id":7');
    expect(line).toContain('"agent":"triage"');
  });

  it("maskuje API klíče", () => {
    const { lines, stream } = capture();
    createLogger("test", { level: "info" }, stream).info({
      apiKey: "sk-123",
      headers: { authorization: "Bearer x" },
    });
    expect(lines.join("")).not.toContain("sk-123");
    expect(lines.join("")).not.toContain("Bearer x");
  });
});

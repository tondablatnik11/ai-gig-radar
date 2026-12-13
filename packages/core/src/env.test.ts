import { describe, expect, it } from "vitest";
import { EnvError, PublicEnvSchema, ServerEnvSchema, SeedEnvSchema, parseEnv } from "./env";

const base = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_0123456789abcdef",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_0123456789abcdefghij",
};

describe("parseEnv", () => {
  it("doplní výchozí prahy a limity", () => {
    const env = parseEnv(ServerEnvSchema, base);
    expect(env.TRIAGE_THRESHOLD).toBe(75);
    expect(env.DISPLAY_THRESHOLD).toBe(85);
    expect(env.NOTIFY_THRESHOLD).toBe(95);
    expect(env.DAILY_LLM_REQUEST_BUDGET).toBe(2000);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.APP_BASE_URL).toBe("http://localhost:3000");
  });

  it("převede číselné řetězce a prázdné hodnoty bere jako nenastavené", () => {
    const env = parseEnv(ServerEnvSchema, { ...base, TRIAGE_THRESHOLD: "60", LOG_LEVEL: "" });
    expect(env.TRIAGE_THRESHOLD).toBe(60);
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("nenastavené proměnné z CI (prázdný řetězec) nedají práh 0", () => {
    const env = parseEnv(ServerEnvSchema, {
      ...base,
      NOTIFY_THRESHOLD: "",
      APP_BASE_URL: "",
      TELEGRAM_BOT_TOKEN: "",
    });
    expect(env.NOTIFY_THRESHOLD).toBe(95);
    expect(env.APP_BASE_URL).toBe("http://localhost:3000");
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined();
  });

  it("odmítne práh mimo 0–100", () => {
    expect(() => parseEnv(ServerEnvSchema, { ...base, NOTIFY_THRESHOLD: "140" })).toThrow(EnvError);
  });

  it("v chybě uvede název proměnné, ale nikdy její hodnotu", () => {
    const secret = "sb_secret_TOHLE_NESMI_DO_LOGU";
    try {
      parseEnv(SeedEnvSchema, { ...base, SUPABASE_SERVICE_ROLE_KEY: secret, OWNER_EMAIL: "x" });
      expect.unreachable("parseEnv měl vyhodit chybu");
    } catch (error) {
      expect(error).toBeInstanceOf(EnvError);
      const message = (error as Error).message;
      expect(message).toContain("OWNER_EMAIL");
      expect(message).not.toContain(secret);
    }
  });

  it("veřejné schéma neobsahuje service role klíč", () => {
    const env = parseEnv(PublicEnvSchema, base);
    expect(Object.keys(env)).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });
});

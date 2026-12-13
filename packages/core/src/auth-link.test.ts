import { describe, expect, it } from "vitest";
import { parseAuthLink } from "./auth-link";

const params = (query: string) => new URLSearchParams(query);

describe("parseAuthLink", () => {
  it("výchozí šablona Supabase (PKCE) vrátí code", () => {
    expect(parseAuthLink(params("code=a568870d-6903-4c7b-8eb6-bd4ec319b6e0&next=%2Fjobs"))).toEqual(
      { kind: "code", code: "a568870d-6903-4c7b-8eb6-bd4ec319b6e0", next: "/jobs" },
    );
  });

  it("vlastní šablona vrátí token_hash a typ", () => {
    expect(parseAuthLink(params("token_hash=pkce_abc&type=email&next=%2Fjobs%2F5"))).toEqual({
      kind: "otp",
      tokenHash: "pkce_abc",
      type: "email",
      next: "/jobs/5",
    });
  });

  it("token_hash má přednost před code", () => {
    expect(parseAuthLink(params("token_hash=h&type=magiclink&code=c")).kind).toBe("otp");
  });

  it("neznámý typ OTP je neplatný odkaz", () => {
    expect(parseAuthLink(params("token_hash=h&type=sms"))).toEqual({
      kind: "invalid",
      reason: "unknown_otp_type",
      next: "/jobs",
    });
  });

  it("odkaz bez code i token_hash je neplatný", () => {
    expect(parseAuthLink(params("next=%2Fjobs"))).toEqual({
      kind: "invalid",
      reason: "missing_params",
      next: "/jobs",
    });
    expect(parseAuthLink(params("code=&token_hash=")).kind).toBe("invalid");
  });

  it("next mimo aplikaci nahradí výchozí cestou", () => {
    expect(parseAuthLink(params("code=c&next=https%3A%2F%2Fevil.example")).next).toBe("/jobs");
    expect(parseAuthLink(params("code=c&next=%2F%2Fevil.example")).next).toBe("/jobs");
  });

  it("po přihlášení nikdy nevede zpět do /auth ani na /login", () => {
    expect(parseAuthLink(params("code=c&next=%2Fauth%2Fsignout")).next).toBe("/jobs");
    expect(parseAuthLink(params("code=c&next=%2Flogin")).next).toBe("/jobs");
  });
});

import { describe, expect, it } from "vitest";
import { buildLoginLink, isLocalBaseUrl } from "./login-link";

describe("isLocalBaseUrl", () => {
  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
    "http://app.localhost",
  ])("povolí lokální adresu %s", (url) => {
    expect(isLocalBaseUrl(url)).toBe(true);
  });

  it.each(["https://gig-radar.vercel.app", "http://localhost.evil.example", "nesmysl"])(
    "odmítne %s",
    (url) => {
      expect(isLocalBaseUrl(url)).toBe(false);
    },
  );
});

describe("buildLoginLink", () => {
  it("sestaví odkaz na /auth/confirm s token_hash a typem magiclink", () => {
    const link = new URL(buildLoginLink("http://localhost:3000", "abc+/=", "/jobs"));
    expect(link.origin).toBe("http://localhost:3000");
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("token_hash")).toBe("abc+/=");
    expect(link.searchParams.get("type")).toBe("magiclink");
    expect(link.searchParams.get("next")).toBe("/jobs");
  });

  it("zachová cestu v base URL bez zdvojeného lomítka", () => {
    expect(buildLoginLink("http://localhost:3000/", "t", "/jobs")).toMatch(
      /^http:\/\/localhost:3000\/auth\/confirm\?/,
    );
  });
});

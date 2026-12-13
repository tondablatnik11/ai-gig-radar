/** Hostitelé, pro které smí vývojový skript vydat přihlašovací odkaz. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True jen pro lokální vývojovou adresu (localhost, 127.0.0.1, [::1], *.localhost). */
export function isLocalBaseUrl(value: string): boolean {
  try {
    const { hostname } = new URL(value);
    return LOCAL_HOSTS.has(hostname) || hostname.endsWith(".localhost");
  } catch {
    return false;
  }
}

/** Odkaz na /auth/confirm ve tvaru, jaký posílá vlastní šablona e-mailu (token_hash). */
export function buildLoginLink(baseUrl: string, hashedToken: string, next: string): string {
  const url = new URL("/auth/confirm", baseUrl);
  url.searchParams.set("token_hash", hashedToken);
  url.searchParams.set("type", "magiclink");
  url.searchParams.set("next", next);
  return url.toString();
}

// ---------------------------------------------------------------------------------------
// Ohleduplný HTTP klient pro zdroje: identifikovatelný User-Agent, robots.txt (včetně
// crawl-delay), odstup mezi požadavky na doménu, podmíněné požadavky (ETag /
// Last-Modified), timeout a omezené opakování při 429/5xx podle Retry-After.
// Žádné obcházení anti-bot ochran: CAPTCHA / 403 se nikdy neobchází, zdroj jen selže.
// ---------------------------------------------------------------------------------------

export const DEFAULT_USER_AGENT =
  "AI-Gig-Radar/0.1 (personal freelance job aggregator; low-frequency, respects robots.txt)";

export class RobotsDisallowedError extends Error {
  constructor(readonly url: string) {
    super(`robots.txt zakazuje ${url}`);
    this.name = "RobotsDisallowedError";
  }
}

export class HttpStatusError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`HTTP ${status} pro ${url}`);
    this.name = "HttpStatusError";
  }
}

export interface RobotsRules {
  rules: Array<{ allow: boolean; path: string }>;
  crawlDelayMs: number | null;
}

/** Parser robots.txt – skupina pro náš UA (podle tokenu) nebo `*`. */
export function parseRobots(text: string, agentToken = "ai-gig-radar"): RobotsRules {
  type Group = { agents: string[]; rules: RobotsRules["rules"]; crawlDelayMs: number | null };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelayMs: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === "disallow" && value) current.rules.push({ allow: false, path: value });
    else if (field === "allow" && value) current.rules.push({ allow: true, path: value });
    else if (field === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelayMs = seconds * 1000;
    }
  }
  const specific = groups.find((group) =>
    group.agents.some((agent) => agentToken.includes(agent) && agent !== "*"),
  );
  const chosen = specific ?? groups.find((group) => group.agents.includes("*"));
  return chosen
    ? { rules: chosen.rules, crawlDelayMs: chosen.crawlDelayMs }
    : { rules: [], crawlDelayMs: null };
}

function patternToRegex(path: string): RegExp {
  const anchored = path.endsWith("$");
  const body = (anchored ? path.slice(0, -1) : path)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** Nejdelší shodné pravidlo vyhrává, při shodě délky má přednost Allow (RFC 9309). */
export function isAllowedByRobots(rules: RobotsRules, pathWithQuery: string): boolean {
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of rules.rules) {
    if (!patternToRegex(rule.path).test(pathWithQuery)) continue;
    const length = rule.path.length;
    if (!best || length > best.length || (length === best.length && rule.allow)) {
      best = { allow: rule.allow, length };
    }
  }
  return best ? best.allow : true;
}

export interface HttpResponse {
  status: number;
  url: string;
  text: string;
  etag: string | null;
  lastModified: string | null;
  notModified: boolean;
  /** Hlavička Content-Type (null u 304 nebo když chybí) */
  contentType?: string | null;
}

export interface PoliteHttpOptions {
  userAgent?: string;
  /** Minimální odstup mezi požadavky na stejnou doménu (robots crawl-delay může být víc). */
  minDelayMs?: number;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /**
   * Kontrola cílové adresy před každým požadavkem i krokem přesměrování (ochrana proti SSRF
   * u cizích webů). Když je nastavená, přesměrování se sleduje ručně.
   */
  guard?: (url: URL) => Promise<void>;
  /** Strop velikosti těla odpovědi v bajtech (delší se ořízne, větší Content-Length se odmítne). */
  maxBytes?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PoliteHttpClient {
  private readonly robotsCache = new Map<string, Promise<RobotsRules>>();
  private readonly lastRequestAt = new Map<string, number>();
  private readonly userAgent: string;
  private readonly minDelayMs: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly guard: ((url: URL) => Promise<void>) | null;
  private readonly maxBytes: number | null;

  constructor(options: PoliteHttpOptions = {}) {
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.minDelayMs = options.minDelayMs ?? 3000;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.guard = options.guard ?? null;
    this.maxBytes = options.maxBytes ?? null;
  }

  private async raw(
    url: string,
    headers: Record<string, string>,
  ): Promise<{ response: Response; url: string }> {
    if (!headers.cookie && !this.guard) {
      const response = await this.fetchImpl(url, {
        headers: { "user-agent": this.userAgent, ...headers },
        redirect: "follow",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return { response, url: response.url || url };
    }
    // Ruční přesměrování: cookie smí jen v rámci stejného originu, guard ověří každý krok
    const origin = new URL(url).origin;
    let current = url;
    for (let hop = 0; hop <= 5; hop += 1) {
      if (this.guard) await this.guard(new URL(current));
      const response = await this.fetchImpl(current, {
        headers: { "user-agent": this.userAgent, ...headers },
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) {
        return { response, url: current };
      }
      const next = new URL(location, current);
      if (headers.cookie && next.origin !== origin) {
        throw new Error(`Přesměrování mimo ${origin} – požadavek s cookie se nedokončí`);
      }
      current = next.toString();
    }
    throw new Error("Příliš mnoho přesměrování");
  }

  /** Přečte tělo odpovědi nejvýš do `maxBytes` (pokud je nastaven). */
  private async readBody(response: Response): Promise<string> {
    if (this.maxBytes === null) return response.text();
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > this.maxBytes) {
      await response.body?.cancel();
      throw new Error(`Odpověď je příliš velká (${declared} B)`);
    }
    if (!response.body) return "";
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < this.maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const room = this.maxBytes - total;
      chunks.push(value.length > room ? value.subarray(0, room) : value);
      total += Math.min(value.length, room);
    }
    await reader.cancel().catch(() => undefined);
    const buffer = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.length;
    }
    return new TextDecoder("utf-8").decode(buffer);
  }

  private robotsFor(origin: string): Promise<RobotsRules> {
    let cached = this.robotsCache.get(origin);
    if (!cached) {
      cached = (async () => {
        await this.throttle(origin, this.minDelayMs);
        const { response } = await this.raw(`${origin}/robots.txt`, { accept: "text/plain" });
        // 4xx = robots.txt neexistuje → vše povoleno; 5xx = nedostupné → raději nic (RFC 9309)
        if (response.status >= 500)
          return { rules: [{ allow: false, path: "/" }], crawlDelayMs: null };
        if (!response.ok) return { rules: [], crawlDelayMs: null };
        return parseRobots(await this.readBody(response));
      })();
      this.robotsCache.set(origin, cached);
    }
    return cached;
  }

  private async throttle(origin: string, delayMs: number): Promise<void> {
    const last = this.lastRequestAt.get(origin);
    if (last !== undefined) {
      const wait = last + delayMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequestAt.set(origin, this.now());
  }

  /** GET s kontrolou robots.txt, odstupem, podmíněnými hlavičkami a omezeným opakováním. */
  async get(
    url: string,
    options: {
      etag?: string | null;
      lastModified?: string | null;
      accept?: string;
      /** Hlavička Cookie (přihlášení uživatele); posílá se jen na origin z `url`. */
      cookie?: string | null;
    } = {},
  ): Promise<HttpResponse> {
    const target = new URL(url);
    const robots = await this.robotsFor(target.origin);
    if (!isAllowedByRobots(robots, `${target.pathname}${target.search}`)) {
      throw new RobotsDisallowedError(url);
    }
    const delay = Math.max(this.minDelayMs, robots.crawlDelayMs ?? 0);
    const headers: Record<string, string> = {
      accept: options.accept ?? "text/html,application/xhtml+xml",
    };
    if (options.etag) headers["if-none-match"] = options.etag;
    if (options.lastModified) headers["if-modified-since"] = options.lastModified;
    if (options.cookie) headers.cookie = options.cookie;

    for (let attempt = 0; ; attempt += 1) {
      await this.throttle(target.origin, delay);
      const { response, url: finalUrl } = await this.raw(url, headers);
      if (response.status === 304) {
        return {
          status: 304,
          url,
          text: "",
          etag: options.etag ?? null,
          lastModified: options.lastModified ?? null,
          notModified: true,
        };
      }
      if (response.ok) {
        return {
          status: response.status,
          url: finalUrl,
          text: await this.readBody(response),
          etag: response.headers.get("etag"),
          lastModified: response.headers.get("last-modified"),
          notModified: false,
          contentType: response.headers.get("content-type"),
        };
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= this.maxRetries) throw new HttpStatusError(url, response.status);
      const retryAfter = Number(response.headers.get("retry-after"));
      const backoff =
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000 * 2 ** attempt;
      await this.sleep(Math.min(backoff, 60_000));
    }
  }
}

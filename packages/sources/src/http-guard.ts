import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Ochrana proti SSRF při stahování cizích webů: adresy webů pocházejí z OpenStreetMap,
 * které může upravit kdokoli. Povoleny jsou jen http(s) na standardních portech a jména,
 * která se překládají výhradně na veřejné adresy. (Zbytkové riziko: DNS rebinding mezi
 * kontrolou a požadavkem – běh je v izolovaném runneru bez tajných interních služeb.)
 */

type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

function ipv4ToNumber(address: string): number {
  return address.split(".").reduce((acc, part) => acc * 256 + Number(part), 0);
}

function inRange(address: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToNumber(address) & mask) >>> 0 === (ipv4ToNumber(base) & mask) >>> 0;
}

const PRIVATE_V4: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

/** Je adresa lokální, privátní, link-local, CGNAT, multicast nebo rezervovaná? */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return PRIVATE_V4.some(([base, bits]) => inRange(address, base, bits));
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("ff")
    );
  }
  return true;
}

/** Vyhodí chybu, pokud URL nevede na veřejný web (http/https, port 80/443). */
export async function assertPublicUrl(url: URL, deps: { lookup?: LookupFn } = {}): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`nepodporovaný protokol ${url.protocol}`);
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new Error(`nestandardní port ${url.port}`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("adresa vede na neveřejnou síť");
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("adresa vede na neveřejnou síť");
    return;
  }
  const addresses = await (deps.lookup ?? defaultLookup)(host);
  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error("adresa vede na neveřejnou síť");
  }
}

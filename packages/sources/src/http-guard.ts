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

/** Rozloží IPv6 adresu na 8 šestnáctibitových bloků (včetně „::“ a vložené IPv4). */
function ipv6Hextets(address: string): number[] | null {
  let text = address.toLowerCase().replace(/%.*$/, "");
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1]) {
    if (isIP(dotted[1]) !== 4) return null;
    const value = ipv4ToNumber(dotted[1]);
    text = `${text.slice(0, -dotted[1].length)}${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) =>
    part ? part.split(":").map((hex) => Number.parseInt(hex, 16)) : [];
  const head = parse(halves[0] ?? "");
  const tail = halves.length === 2 ? parse(halves[1] ?? "") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const hextets = [...head, ...Array<number>(Math.max(missing, 0)).fill(0), ...tail];
  return hextets.length === 8 && hextets.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff)
    ? hextets
    : null;
}

function ipv4FromHextets(high: number, low: number): string {
  return [high >>> 8, high & 0xff, low >>> 8, low & 0xff].join(".");
}

/** Je adresa lokální, privátní, link-local, CGNAT, multicast nebo rezervovaná? */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return PRIVATE_V4.some(([base, bits]) => inRange(address, base, bits));
  if (family !== 6) return true;
  const h = ipv6Hextets(address);
  if (!h) return true;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const zeroPrefix = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0;
  // ::ffff:a.b.c.d (IPv4-mapped) a ::a.b.c.d (IPv4-compatible, včetně :: a ::1)
  if (zeroPrefix && (h5 === 0xffff || h5 === 0)) {
    if (h5 === 0 && h6 === 0) return true; // ::, ::1 a ::0.0.x.x
    return isPrivateAddress(ipv4FromHextets(h6, h7));
  }
  // Veřejná je jen globální unicast 2000::/3 (seznam povolených – vše ostatní, včetně
  // NAT64 64:ff9b::/32, unique local, link-local a multicastu, se odmítne)
  if ((h0 & 0xe000) !== 0x2000) return true;
  // 6to4 2002::/16 nese IPv4 uvnitř
  if (h0 === 0x2002) return isPrivateAddress(ipv4FromHextets(h1, h2));
  return (
    (h0 === 0x2001 && h1 === 0x0000) || // Teredo 2001::/32
    (h0 === 0x2001 && h1 === 0x0db8) || // dokumentační 2001:db8::/32
    (h0 === 0x3fff && (h1 & 0xf000) === 0) // dokumentační 3fff::/20
  );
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

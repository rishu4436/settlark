export type Lookup = (host: string) => Promise<string[]>;

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.internal",
]);

function ipv4Blocked(host: string): boolean {
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  return false;
}

function ipv6Blocked(host: string): boolean {
  const value = host.toLowerCase();
  return value === "::1" || value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe80");
}

export function inspectUrl(raw: string, allowLoopback: boolean): { ok: true; url: URL } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "Unparseable URL" };
  }
  if (url.username || url.password) return { ok: false, reason: "Credentials in URL" };
  if (url.protocol !== "https:" && !(allowLoopback && url.protocol === "http:")) {
    return { ok: false, reason: "Only HTTPS destinations are allowed" };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTS.has(host) && !allowLoopback) return { ok: false, reason: "Blocked host" };
  if ((ipv4Blocked(host) || ipv6Blocked(host)) && !allowLoopback) return { ok: false, reason: "Private address" };
  return { ok: true, url };
}

export async function assertPublicDestination(raw: string, lookup: Lookup, allowLoopback: boolean): Promise<URL> {
  const inspected = inspectUrl(raw, allowLoopback);
  if (!inspected.ok) throw new Error(inspected.reason);
  const host = inspected.url.hostname.replace(/^\[|\]$/g, "");
  if (ipv4Blocked(host) || ipv6Blocked(host)) {
    if (!allowLoopback) throw new Error("Private address");
    return inspected.url;
  }
  const addresses = await lookup(host);
  if (addresses.length === 0) throw new Error("DNS returned no addresses");
  for (const address of addresses) {
    if ((ipv4Blocked(address) || ipv6Blocked(address) || address === "0.0.0.0") && !allowLoopback) {
      throw new Error("Destination resolves to a private address");
    }
  }
  return inspected.url;
}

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
  if (a === 0 || a === 10 || a === 127 || a! >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  return false;
}

function ipv6Blocked(host: string): boolean {
  const value = host.toLowerCase();
  // Only global unicast addresses. Exclude transition and documentation prefixes as well.
  return value.includes(":") && (!/^[23][0-9a-f]{3}:/.test(value) ||
    value.startsWith("2002:") || value.startsWith("2001:db8:") || value.startsWith("2001:0:") || value.startsWith("2001::"));
}

function isLoopback(host: string): boolean {
  return host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

export function inspectUrl(raw: string, allowLoopback: boolean): { ok: true; url: URL } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "Unparseable URL" };
  }
  if (url.username || url.password) return { ok: false, reason: "Credentials in URL" };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const local = allowLoopback && (host === "localhost" || isLoopback(host));
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    return { ok: false, reason: "Only HTTPS destinations are allowed" };
  }
  if (BLOCKED_HOSTS.has(host) && !local) return { ok: false, reason: "Blocked host" };
  if ((ipv4Blocked(host) || ipv6Blocked(host)) && !local) return { ok: false, reason: "Private address" };
  return { ok: true, url };
}

export async function assertPublicDestination(raw: string, lookup: Lookup, allowLoopback: boolean): Promise<URL> {
  const inspected = inspectUrl(raw, allowLoopback);
  if (!inspected.ok) throw new Error(inspected.reason);
  const host = inspected.url.hostname.replace(/^\[|\]$/g, "");
  if (ipv4Blocked(host) || ipv6Blocked(host)) {
    return inspected.url;
  }
  const addresses = await lookup(host);
  if (addresses.length === 0) throw new Error("DNS returned no addresses");
  for (const address of addresses) {
    const allowedLoopback = allowLoopback && host === "localhost" && isLoopback(address);
    if ((host === "localhost" || ipv4Blocked(address) || ipv6Blocked(address)) && !allowedLoopback) {
      throw new Error("Destination resolves to a private address");
    }
  }
  return inspected.url;
}

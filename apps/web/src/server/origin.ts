/** Production uses APP_ORIGIN. Previews also allow this deployment's Vercel host so SIWE can succeed. */

function asOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  const trimmed = value.trim().replace(/\/$/, "");
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  return `https://${trimmed}`;
}

export function allowedOrigins(): string[] {
  const list = new Set<string>();
  const app = asOrigin(process.env.APP_ORIGIN);
  const vercel = asOrigin(process.env.VERCEL_URL);
  const branch = asOrigin(process.env.VERCEL_BRANCH_URL);
  if (app) list.add(app);
  if (process.env.VERCEL_ENV === "preview") {
    if (vercel) list.add(vercel);
    if (branch) list.add(branch);
  }
  if (list.size === 0) list.add("http://localhost:3000");
  return [...list];
}

export function publicOrigin(request?: Request): string {
  const header = request?.headers.get("origin");
  if (header && allowedOrigins().includes(header.replace(/\/$/, ""))) return header.replace(/\/$/, "");
  if (process.env.VERCEL_ENV === "preview") {
    return asOrigin(process.env.VERCEL_URL) ?? allowedOrigins()[0]!;
  }
  return asOrigin(process.env.APP_ORIGIN) ?? "http://localhost:3000";
}

export function appOrigin(request?: Request): { domain: string; uri: string } {
  const url = new URL(publicOrigin(request));
  return { domain: url.host, uri: url.origin };
}

export function originAllowed(request: Request): boolean {
  const requestOrigin = request.headers.get("origin");
  if (!requestOrigin) return true;
  return allowedOrigins().includes(requestOrigin.replace(/\/$/, ""));
}

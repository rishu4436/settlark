import { lookup } from "node:dns/promises";
import { assertPublicDestination } from "@settlark/core";

/** Provider calls go through one SSRF-guarded HTTP transport: HTTPS only (loopback only in development),
 *  DNS checked against private ranges, no redirects, bounded time and body size. */
export type ProviderTransport = {
  post: (endpoint: string, path: "/quote" | "/execute", body: unknown) => Promise<unknown>;
};

export class ProviderCallError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ProviderCallError";
  }
}

async function resolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, verbatim: true })).map((r) => r.address);
}

export function httpTransport(opts: { allowLoopback: boolean; timeoutMs?: number; maxBytes?: number }): ProviderTransport {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxBytes = opts.maxBytes ?? 128_000;
  return {
    post: async (endpoint, path, body) => {
      let url: URL;
      try {
        url = await assertPublicDestination(new URL(path.replace(/^\//, ""), endpoint.endsWith("/") ? endpoint : `${endpoint}/`).toString(), resolve, opts.allowLoopback);
      } catch (error) {
        throw new ProviderCallError(`provider endpoint refused: ${error instanceof Error ? error.message : "invalid"}`, false);
      }
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          redirect: "manual",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new ProviderCallError("provider unreachable or timed out", true);
      }
      if (response.status >= 300 && response.status < 400) throw new ProviderCallError("provider redirect refused", false);
      const text = await response.text();
      if (Buffer.byteLength(text) > maxBytes) throw new ProviderCallError("provider response too large", false);
      if (!response.ok) throw new ProviderCallError(`provider returned ${response.status}`, response.status >= 500);
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new ProviderCallError("provider returned invalid JSON", false);
      }
    },
  };
}

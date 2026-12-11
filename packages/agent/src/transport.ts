import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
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

type DestinationOptions = {
  allowLoopback: boolean;
  timeoutMs: number;
  maxBytes: number;
  headers: Record<string, string>;
  body: string;
};

/** Connect using the DNS answers checked by the destination policy. The URL still supplies Host and TLS SNI. */
export async function postDestination(raw: string, opts: DestinationOptions): Promise<{ status: number; text: string }> {
  const signal = AbortSignal.timeout(opts.timeoutMs);
  let addresses: LookupAddress[] = [];
  let destination: URL;
  try {
    destination = await assertPublicDestination(raw, async (hostname) => {
      addresses = await lookup(hostname, { all: true, verbatim: true });
      return addresses.map((entry) => entry.address);
    }, opts.allowLoopback);
  } catch {
    throw new ProviderCallError("destination refused by the outbound network policy", false);
  }
  return new Promise((resolve, reject) => {
    const send = destination.protocol === "https:" ? httpsRequest : httpRequest;
    const request = send(destination, {
      method: "POST", signal, agent: false,
      headers: { ...opts.headers, "content-length": Buffer.byteLength(opts.body) },
      lookup: (_hostname, options, callback) => {
        const matches = addresses.filter((entry) => !options.family || entry.family === options.family);
        const first = matches[0];
        if (!first) callback(new Error("No vetted address for the connection family"), "", 0);
        else if (options.all) callback(null, matches);
        else callback(null, first.address, first.family);
      },
    }, (response) => {
      const status = response.statusCode ?? 502;
      if (status < 200 || status >= 300 || !opts.maxBytes) {
        resolve({ status, text: "" });
        response.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      const tooLarge = () => {
        reject(new ProviderCallError("provider response too large", false));
        response.destroy();
      };
      response.on("error", () => reject(new ProviderCallError("provider connection interrupted", true)));
      if (Number(response.headers["content-length"]) > opts.maxBytes) return tooLarge();
      response.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > opts.maxBytes) return tooLarge();
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ status, text: Buffer.concat(chunks).toString("utf8") }));
    });
    request.on("error", () => reject(new ProviderCallError("provider unreachable or timed out", true)));
    request.end(opts.body);
  });
}

export function httpTransport(opts: { allowLoopback: boolean; timeoutMs?: number; maxBytes?: number }): ProviderTransport {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxBytes = opts.maxBytes ?? 128_000;
  return {
    post: async (endpoint, path, body) => {
      let url: string;
      try {
        url = new URL(path.slice(1), endpoint.endsWith("/") ? endpoint : `${endpoint}/`).href;
      } catch {
        throw new ProviderCallError("invalid provider endpoint", false);
      }
      const { status, text } = await postDestination(url, {
        allowLoopback: opts.allowLoopback, timeoutMs, maxBytes,
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      });
      if (status >= 300 && status < 400) throw new ProviderCallError("provider redirect refused", false);
      if (status < 200 || status >= 300) throw new ProviderCallError(`provider returned ${status}`, status >= 500);
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new ProviderCallError("provider returned invalid JSON", false);
      }
    },
  };
}

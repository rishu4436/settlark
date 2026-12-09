import { createHash, createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { canonicalJson } from "./canonical.js";

export const PROVIDER = "settlark-demo";
export const NOTE =
  "This is a SETTLARK-operated demo provider, not an independent partner. The HMAC is a merchant/operator attestation over the canonical payload. It is not x402.";

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const encoded = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(encoded) });
  response.end(encoded);
}

export function attest<T extends Record<string, unknown>>(body: T, secret: string | undefined): T & { attestation?: Record<string, string> } {
  if (!secret) return body;
  const canonical = canonicalJson(body);
  return {
    ...body,
    attestation: {
      scheme: "hmac-sha256",
      role: "merchant-operator",
      not: "x402",
      canonicalSha256: createHash("sha256").update(canonical).digest("hex"),
      signature: createHmac("sha256", secret).update(canonical).digest("hex"),
    },
  };
}

export async function readBody(request: IncomingMessage, limit = 1_000_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += buffer.length;
    if (size > limit) throw new Error("body too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function listen(port: number, onRequest: (request: IncomingMessage, response: ServerResponse) => Promise<void>): void {
  const server = createServer((request, response) => {
    void onRequest(request, response).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "request failed";
      if (!response.headersSent) sendJson(response, 400, { provider: PROVIDER, note: NOTE, error: message });
    });
  });
  server.listen(port, "127.0.0.1");
}

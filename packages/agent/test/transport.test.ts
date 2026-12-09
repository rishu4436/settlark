import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { httpTransport } from "../src/transport.js";

describe("httpTransport", () => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.url ?? "");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  afterAll(() => server.close());

  it("keeps the endpoint path prefix (providers mounted under one origin)", async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const transport = httpTransport({ allowLoopback: true });
    await transport.post(`http://127.0.0.1:${port}/fx-primary`, "/quote", {});
    await transport.post(`http://127.0.0.1:${port}`, "/execute", {});
    expect(seen).toEqual(["/fx-primary/quote", "/execute"]);
  });
});

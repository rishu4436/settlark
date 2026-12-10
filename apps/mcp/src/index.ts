import { callTool, TOOLS } from "./tools.js";

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

function respond(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function fail(id: string | number | null | undefined, code: number, message: string): void {
  if (id === undefined || id === null) return;
  respond({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handle(message: Rpc): Promise<void> {
  const method = message.method ?? "";
  if (message.id === undefined || message.id === null) return;
  if (method === "initialize") {
    respond({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "settlark-mcp", version: "0.1.0" },
      },
    });
    return;
  }
  if (method === "ping") {
    respond({ jsonrpc: "2.0", id: message.id, result: {} });
    return;
  }
  if (method === "tools/list") {
    respond({
      jsonrpc: "2.0",
      id: message.id,
      result: { tools: TOOLS.map(({ name, description, inputSchema, readOnly }) => ({ name, description, inputSchema, annotations: { readOnlyHint: readOnly } })) },
    });
    return;
  }
  if (method === "tools/call") {
    const params = message.params ?? {};
    const name = typeof params.name === "string" ? params.name : "";
    try {
      const result = await callTool(name, params.arguments ?? {});
      respond({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(result) }], isError: false } });
    } catch (error) {
      const text = error instanceof Error ? error.message : "tool failed";
      respond({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text }], isError: true } });
    }
    return;
  }
  fail(message.id, -32601, "Method not found");
}

function consume(buffer: Buffer): { messages: string[]; rest: Buffer } {
  const messages: string[] = [];
  let rest = buffer;
  for (;;) {
    if (rest.length >= 15 && rest.subarray(0, 15).toString("utf8").toLowerCase().startsWith("content-length")) {
      const headerEnd = rest.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const match = /content-length:\s*(\d+)/i.exec(rest.subarray(0, headerEnd).toString("utf8"));
      if (!match) {
        rest = rest.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (rest.length < start + length) break;
      messages.push(rest.subarray(start, start + length).toString("utf8"));
      rest = rest.subarray(start + length);
      continue;
    }
    const newline = rest.indexOf(0x0a);
    if (newline === -1) break;
    const line = rest.subarray(0, newline).toString("utf8").replace(/\r$/, "").trim();
    rest = rest.subarray(newline + 1);
    if (line) messages.push(line);
  }
  return { messages, rest };
}

let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
process.stdin.resume();
process.stdin.on("data", (chunk: Buffer) => {
  pending = Buffer.concat([pending, chunk]);
  const consumed = consume(pending);
  pending = consumed.rest;
  for (const raw of consumed.messages) {
    let message: Rpc;
    try {
      message = JSON.parse(raw) as Rpc;
    } catch {
      fail(null, -32700, "Parse error");
      continue;
    }
    void handle(message);
  }
});

process.stderr.write("settlark-mcp ready\n");

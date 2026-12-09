import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(root, "apps", "mcp", "node_modules", "tsx", "dist", "cli.mjs");
const child = spawn(process.execPath, [tsxCli, path.join(root, "apps", "mcp", "src", "index.ts")], {
  cwd: root,
  stdio: ["pipe", "pipe", "pipe"],
  env: process.env,
});
const pending = new Map();
let stderr = "";
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});
child.stdout.on("data", (chunk) => {
  for (const line of chunk.toString().split(/\n/)) {
    if (!line.trim().startsWith("{")) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    const waiter = pending.get(message.id);
    if (waiter) {
      pending.delete(message.id);
      waiter(message);
    }
  }
});
child.on("error", (error) => {
  console.error(`MCP server could not be started. Install dependencies and run from the repo root. ${error.message}`);
  process.exit(1);
});

function ask(method, params) {
  const id = pending.size + 1;
  const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("MCP server did not answer")), 45000);
    pending.set(id, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
    child.stdin.write(`${body}\n`);
  });
}

try {
  const init = await ask("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "settlark-example", version: "0.1.0" } });
  const listed = await ask("tools/list", {});
  const names = (listed.result?.tools ?? []).map((tool) => tool.name);
  const required = ["balances", "invoices", "orders", "quotes", "rewards", "agent_grants", "create_invoice_draft", "create_workflow_draft"];
  const missing = required.filter((name) => !names.includes(name));
  const signing = (listed.result?.tools ?? []).filter((tool) => /^(sign|send|eth_send)/i.test(tool.name));
  if (!init.result?.serverInfo || missing.length > 0 || signing.length > 0) {
    console.error(`MCP tool list is not the read-only SETTLARK set. Missing: ${missing.join(", ") || "none"}.`);
    process.exit(1);
  }
  console.log(JSON.stringify({ server: init.result.serverInfo, tools: names }, null, 2));
} catch (error) {
  console.error(`MCP example could not talk to the server. ${error instanceof Error ? error.message : "failed"}`);
  if (stderr.trim()) console.error(stderr.trim());
  process.exit(1);
} finally {
  child.stdin.end();
  child.kill();
}

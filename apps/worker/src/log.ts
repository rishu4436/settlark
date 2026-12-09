const SECRET_ENV = ["WORKER_SIGNER_KEY", "ENCRYPTION_KEY", "DATABASE_URL", "PROVIDER_QUOTE_SECRET", "SETTLARK_MCP_TOKEN", "SESSION_SECRET", "RELAYER_PRIVATE_KEY"];

export function safeError(error: unknown): string {
  let message = error instanceof Error ? error.message : "unknown error";
  for (const name of SECRET_ENV) {
    const value = process.env[name];
    if (value && value.length > 0 && message.includes(value)) message = message.split(value).join("[redacted]");
  }
  message = message.replace(/:\/\/[^/\s:@]+:[^/\s@]+@/g, "://[redacted]@");
  return message.slice(0, 800);
}

export function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}

export function rpcHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid";
  }
}

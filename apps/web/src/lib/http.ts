export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function readCsrf(): string | null {
  if (typeof document === "undefined") return null;
  const parts = document.cookie.split(";").map((part) => part.trim());
  const row = parts.find((part) => part.startsWith("sl_csrf="));
  if (!row) return null;
  const value = row.slice("sl_csrf=".length);
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function serverMessage(data: unknown, fallback: string): string {
  if (typeof data === "string" && data.trim()) return data.trim();
  if (!data || typeof data !== "object") return fallback || "Request failed";
  const record = data as Record<string, unknown>;
  if (typeof record.error === "string" && record.error.trim()) return record.error;
  if (typeof record.message === "string" && record.message.trim()) return record.message;
  return fallback || "Request failed";
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Request failed";
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const headers = new Headers(init?.headers);
  if (method !== "GET" && method !== "HEAD") {
    const csrf = readCsrf();
    if (csrf) headers.set("x-settlark-csrf", csrf);
    if (init?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  }
  const response = await fetch(path, { ...init, headers, credentials: "include" });
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = text;
    }
  }
  if (!response.ok && response.status !== 202) {
    throw new ApiError(serverMessage(data, response.statusText || "Request failed"), response.status);
  }
  return data as T;
}

export type ConfirmBody = {
  status?: string;
  confirmations?: string;
  required?: string;
  txHash?: string;
  explorer?: string | null;
  error?: string;
};

export function isPaymentConfirmed(body: ConfirmBody | null | undefined): boolean {
  return body?.status === "confirmed";
}

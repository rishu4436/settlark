export class HttpError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "bad_request",
    /** Extra, non-secret fields returned with the error (e.g. what the wallet must sign next). */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(body, { status, headers });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text) return {};
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON object required");
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError("Invalid JSON", 400, "invalid_json");
  }
}

export function textField(body: Record<string, unknown>, key: string, max = 500): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new HttpError(`${key} is required`);
  }
  return value.trim();
}

export function optionalText(body: Record<string, unknown>, key: string, max = 2000): string | null {
  const value = body[key];
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > max) throw new HttpError(`${key} is invalid`);
  return value.trim();
}

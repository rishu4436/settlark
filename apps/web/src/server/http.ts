export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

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

export async function readBoundedText(source: Request | Response, limit: number): Promise<string> {
  const large = () => new HttpError("Body exceeds size limit", 413, "size");
  if (Number(source.headers.get("content-length")) > limit) throw large();
  const reader = source.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return text + decoder.decode();
      size += part.value.byteLength;
      if (size > limit) throw large();
      text += decoder.decode(part.value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(request: Request, { limit = 256 * 1024, allowEmpty = true } = {}): Promise<Record<string, unknown>> {
  try {
    const text = await readBoundedText(request, limit);
    if (!text && allowEmpty) return {};
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON object required");
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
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

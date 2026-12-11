import { afterEach, expect, it, vi } from "vitest";
import { readJson } from "../src/server/http";
import { clientKey } from "../src/server/rateLimit";

afterEach(() => vi.unstubAllEnvs());

it("uses a validated ingress identity on Vercel and a shared bucket elsewhere", () => {
  const request = new Request("https://app.test", { headers: {
    "x-vercel-forwarded-for": "192.0.2.1", "x-forwarded-for": "192.0.2.2", "x-real-ip": "192.0.2.3",
  } });
  vi.stubEnv("VERCEL", "");
  expect(clientKey(request)).toBe("unknown");
  vi.stubEnv("VERCEL", "1");
  expect(clientKey(request)).toBe("192.0.2.1");
  expect(clientKey(new Request("https://app.test", { headers: { "x-vercel-forwarded-for": "invalid" } }))).toBe("unknown");
});

it("rejects an oversized body even when no content length is supplied", async () => {
  const request = new Request("https://app.test", { method: "POST", body: JSON.stringify({ payload: "a".repeat(100) }) });
  expect(request.headers.get("content-length")).toBeNull();
  await expect(readJson(request, { limit: 20 })).rejects.toMatchObject({ status: 413, code: "size" });
});

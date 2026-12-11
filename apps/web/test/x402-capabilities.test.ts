import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/v1/x402/capabilities/route";

afterEach(() => vi.unstubAllGlobals());

it("requires the exact scheme and Aevum network in the facilitator response", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }] }))
    .mockResolvedValueOnce(Response.json({ kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:44005" }] }));
  vi.stubGlobal("fetch", fetch);
  expect(await (await GET()).json()).toMatchObject({ status: "discovered", nativeAevumExact: false });
  expect(await (await GET()).json()).toMatchObject({ status: "discovered", nativeAevumExact: true });
});

it("blocks malformed facilitator data", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ kinds: [null, {}] })));
  const response = await GET();
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ status: "BLOCKED" });
});

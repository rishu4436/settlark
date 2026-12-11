import { afterEach, describe, expect, it, vi } from "vitest";
import { TUSD8_ADDRESS } from "@settlark/chain";
import { getDb } from "@settlark/db";
import { handleAgentPay } from "./agent-pay";

vi.mock("@settlark/db", async (importActual) => ({
  ...await importActual<typeof import("@settlark/db")>(),
  getDb: vi.fn(),
}));
vi.mock("./rateLimit", () => ({ rateLimit: vi.fn() }));
vi.mock("./wallet", () => ({ sessionWallet: vi.fn(async () => "0x0000000000000000000000000000000000000011") }));
vi.mock("./session", () => ({
  requireUser: vi.fn(async () => ({ userId: "fixture-user" })),
  requireCsrf: vi.fn(async () => ({ userId: "fixture-user" })),
}));

const url = "http://localhost/api/v1/agent-pay";
const OWNER = "0x0000000000000000000000000000000000000011";
const AGENT = "0x0000000000000000000000000000000000000012";
const VAULT = "0x0000000000000000000000000000000000000013";
const SELLER = "0x0000000000000000000000000000000000000014";
const QUOTE_ID = "00000000-0000-4000-8000-000000000001";
const credential = { id: "00000000-0000-4000-8000-000000000002", userId: "fixture-user", owner: OWNER, agent: AGENT };

function enable() {
  vi.stubEnv("CHAIN_ID", "44005");
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/fixture");
  vi.stubEnv("AGENT_PAY_ENABLED", "true");
  vi.stubEnv("AGENT_VAULT_ADDRESS", VAULT);
  vi.stubEnv("AGENT_PAY_SELLER_ADDRESS", SELLER);
  vi.stubEnv("TUSD8_ADDRESS", TUSD8_ADDRESS);
  vi.stubEnv("NEXT_PUBLIC_TUSD8_ADDRESS", TUSD8_ADDRESS);
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("Agent Pay route contracts", () => {
  it("advertises disabled configuration without credentials unless explicitly configured", async () => {
    enable();
    vi.stubEnv("AGENT_PAY_ENABLED", "false");
    const res = await handleAgentPay(new Request(`${url}/config`), ["config"]);
    expect(await res.json()).toEqual({ chainId: 44005, token: TUSD8_ADDRESS, vault: VAULT, enabled: false });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const s = await handleAgentPay(new Request(`${url}/services`), ["services"]);
    expect(await s.json()).toEqual({ services: [] });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("binds service discovery to the configured recipient and fixed base-unit price", async () => {
    enable();
    const r = await handleAgentPay(new Request(`${url}/services`), ["services"]);
    const body = await r.json() as { services: { id: string; recipient: string; amount: string }[] };
    expect(body.services).toHaveLength(2);
    expect(body.services).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "document-hash", recipient: SELLER, amount: "10000" }),
      expect.objectContaining({ id: "bitcoin-market", recipient: SELLER, amount: "10000" }),
    ]));
  });

  it("returns one credential value once and only persists its hash", async () => {
    enable();
    const persisted = vi.fn(() => ({ returning: async () => [{ id: credential.id }] }));
    vi.mocked(getDb).mockReturnValue({ insert: () => ({ values: persisted }) } as unknown as ReturnType<typeof getDb>);
    const request = new Request(`${url}/credentials`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agent: AGENT }) });
    const res = await handleAgentPay(request, ["credentials"]);
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toMatchObject({ id: credential.id, owner: OWNER, agent: AGENT, token: expect.stringMatching(/^sl_agent_[\w-]{43}$/) });
    expect(persisted).toHaveBeenCalledWith(expect.objectContaining({ userId: credential.userId, owner: OWNER, agent: AGENT, tokenHash: expect.stringMatching(/^[a-f\d]{64}$/) }));
    expect(JSON.stringify(persisted.mock.calls)).not.toContain(created.token);
  });

  it("does not release results for a prepared quote before canonical verification", async () => {
    enable();
    const pending = {
      id: QUOTE_ID, serviceId: "document-hash", chainId: 44005, token: TUSD8_ADDRESS, vault: VAULT, owner: OWNER, agent: AGENT, recipient: SELLER,
      amount: "10000", expiresAt: new Date(Date.now() + 20_000), epoch: "2", inputHash: "fixture digest not yet delivered",
      verifiedAt: null, txHash: null, blockNumber: null, blockHash: null,
    };
    const rows = vi.fn().mockResolvedValueOnce([credential]).mockResolvedValueOnce([{ quote: pending }]);
    const where = () => ({ limit: rows });
    vi.mocked(getDb).mockReturnValue({ select: () => ({ from: () => ({ where, innerJoin: () => ({ where }) }) }) } as unknown as ReturnType<typeof getDb>);
    const r = await handleAgentPay(new Request(`${url}/receipt/${QUOTE_ID}`, {
      headers: { authorization: `Bearer sl_agent_${"a".repeat(43)}` },
    }), ["receipt", QUOTE_ID]);
    expect(r.status).toBe(200);
    const data = await r.json();
    expect(data).toMatchObject({ quoteId: QUOTE_ID, status: "prepared" });
    expect(data).not.toHaveProperty("result");
    expect(data).not.toHaveProperty("inputHash");
  });
});

import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@settlark/db";
import { AEVUM_CHAIN_ID, TUSD8_ADDRESS, TUSD8_DECIMALS, FINALITY_BLOCKS, agentVaultAbi, erc20Abi, explorerTx, publicClientFor } from "@settlark/chain";
import { decodeEventLog, encodeFunctionData, getAddress, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { randomToken, sha256 } from "./crypto";
import { HttpError, json, textField } from "./http";
import { chainConfig } from "./onchain";
import { rateLimit } from "./rateLimit";
import { requireCsrf, requireUser } from "./session";
import { sessionWallet } from "./wallet";

const DOCUMENT = "document-hash";
const BITCOIN = "bitcoin-market";
const AMOUNT = 10_000n; // 0.01 tUSD8; fixed by SETTLARK, never by the agent.

const CATALOG = [
  {
    id: DOCUMENT,
    name: "Document fingerprint",
    description: "Returns a SHA-256 fingerprint of the supplied text after canonical payment confirmation.",
    amount: AMOUNT,
    category: "utility",
  },
  {
    id: BITCOIN,
    name: "Bitcoin market intelligence",
    description: "CoinGecko spot USD price, market cap, 24h volume and 24h change for bitcoin. Not investment advice. Paid after vault confirmation.",
    amount: AMOUNT,
    category: "market-intelligence",
  },
] as const;
const TTL = 5 * 60 * 1_000;
const MAX_BODY_BYTES = 32_768; // Supports JSON escaping of up to 4096 input UTF-8 bytes.
const CREDENTIAL_TTL = 24 * 60 * 60 * 1_000;
const HASH = /^0x[\da-f]{64}$/i;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
type Quote = typeof schema.agentPayQuotes.$inferSelect;
type Credential = typeof schema.agentPayCredentials.$inferSelect;
const db = getDb;
const respond = (body: unknown, status = 200) => json(body, status, { "cache-control": "no-store" });

function nullableAddress(value: string | undefined): Address | null {
  const a = value?.trim();
  return a && isAddress(a) && a.toLowerCase() !== zeroAddress ? getAddress(a) : null;
}
function address(value: string | undefined): Address {
  const result = nullableAddress(value);
  if (!result) throw new HttpError("A nonzero wallet address is required", 400, "address");
  return result;
}
function publicConfig() {
  try {
    const deployment = chainConfig();
    const vault = nullableAddress(process.env.AGENT_VAULT_ADDRESS);
    const seller = nullableAddress(process.env.AGENT_PAY_SELLER_ADDRESS);
    const hostingChainAllowed = !process.env.VERCEL || deployment.chainId === AEVUM_CHAIN_ID;
    const enabled = hostingChainAllowed && process.env.AGENT_PAY_ENABLED === "true" && Boolean(
      process.env.DATABASE_URL?.trim() && vault && seller && vault !== seller && vault !== deployment.token && seller !== deployment.token,
    );
    return { chainId: deployment.chainId, token: deployment.token, vault, enabled };
  } catch {
    return { chainId: AEVUM_CHAIN_ID, token: TUSD8_ADDRESS, vault: null, enabled: false };
  }
}
function activeConfig() {
  const config = publicConfig();
  if (!config.enabled || !config.vault) throw new HttpError("Agent Pay is not enabled", 503, "agent_pay_disabled");
  return { ...config, vault: config.vault, seller: address(process.env.AGENT_PAY_SELLER_ADDRESS) };
}

async function bodyFrom(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get("content-length");
  const type = request.headers.get("content-type")?.split(";")[0]?.trim();
  if (type !== "application/json") throw new HttpError("JSON request body required", 415, "content_type");
  if (length && Number(length) > MAX_BODY_BYTES) throw new HttpError("Request body exceeds limit", 413, "size");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError("JSON request body required", 400, "invalid_json");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => undefined); throw new HttpError("Request body exceeds limit", 413, "size"); }
      chunks.push(part.value);
    }
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    const value = JSON.parse(decoded) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected object");
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError("Invalid JSON", 400, "invalid_json");
  } finally { reader.releaseLock(); }
}

export async function requireAgentPayBearer(request: Request): Promise<Credential> {
  return bearer(request, publicConfig().chainId);
}

async function bearer(request: Request, chainId: number): Promise<Credential> {
  await rateLimit(request, "public.read");
  const provided = request.headers.get("authorization");
  const match = /^Bearer (sl_agent_[A-Za-z0-9_-]{43})$/.exec(provided ?? "");
  if (!match) throw new HttpError("An Agent Pay bearer credential is required", 401, "agent_credential");
  const [credential] = await db().select().from(schema.agentPayCredentials)
    .where(and(eq(schema.agentPayCredentials.tokenHash, sha256(match[1]!)), eq(schema.agentPayCredentials.chainId, chainId),
      isNull(schema.agentPayCredentials.revokedAt), gt(schema.agentPayCredentials.expiresAt, new Date()))).limit(1);
  if (!credential) throw new HttpError("Agent credential is missing, expired or revoked", 401, "agent_credential");
  const current = await sessionWallet(credential.userId);
  if (current !== credential.owner) throw new HttpError("Credential owner is no longer the configured wallet", 403, "agent_wallet");
  return credential;
}

function view(row: Quote) {
  return {
    quoteId: row.id, serviceId: row.serviceId, chainId: row.chainId, token: row.token, vault: row.vault,
    owner: row.owner, agent: row.agent, recipient: row.recipient, amount: row.amount, expiresAt: row.expiresAt.toISOString(),
    status: row.verifiedAt ? "verified" : row.txHash ? "confirming" : row.expiresAt.getTime() <= Date.now() ? "expired" : row.epoch !== null ? "prepared" : "quoted",
  };
}
function receipt(row: Quote, result?: unknown) {
  if (!row.verifiedAt || !row.txHash || !row.blockHash || !row.blockNumber) return view(row);
  return {
    ...view(row),
    receipt: {
      quoteId: row.id, chainId: row.chainId, token: row.token, vault: row.vault, owner: row.owner, agent: row.agent,
      recipient: row.recipient, amount: row.amount, paymentRef: row.paymentRef, epoch: row.epoch,
      txHash: row.txHash, blockNumber: row.blockNumber, blockHash: row.blockHash, verifiedAt: row.verifiedAt.toISOString(),
      explorer: explorerTx(row.chainId, row.txHash as Hex),
    },
    result: result ?? { algorithm: "SHA-256", digest: row.inputHash },
    resultHash: row.resultHash ?? null,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    rail: "vault_direct",
    protocol: "SETTLARK Agent Vault pay()",
  };
}

async function persistDelivery(row: Quote): Promise<unknown> {
  if (row.resultJson) return row.resultJson;
  if (!row.verifiedAt) return undefined;
  try {
    const result = await deliver(row);
    const resultHash = sha256(JSON.stringify(result));
    await db().update(schema.agentPayQuotes).set({
      resultJson: result,
      resultHash,
      deliveredAt: new Date(),
      deliveryError: null,
    }).where(eq(schema.agentPayQuotes.id, row.id));
    return result;
  } catch (error) {
    const message = error instanceof HttpError ? error.message : "delivery_failed";
    await db().update(schema.agentPayQuotes).set({ deliveryError: message }).where(eq(schema.agentPayQuotes.id, row.id));
    throw error instanceof HttpError ? error : new HttpError(message, 502, "delivery_failed");
  }
}

async function deliver(row: Quote): Promise<unknown> {
  if (row.serviceId === DOCUMENT) return { algorithm: "SHA-256", digest: row.inputHash };
  if (row.serviceId !== BITCOIN) throw new HttpError("Unknown service", 404, "service");
  const response = await fetch(
    "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true&include_last_updated_at=true",
    { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" } },
  );
  if (!response.ok) throw new HttpError("Market provider is unavailable after payment. Delivery failed; this quote is not billed again.", 502, "delivery_failed");
  const body = (await response.json()) as { bitcoin?: { usd?: number; usd_market_cap?: number; usd_24h_vol?: number; usd_24h_change?: number; last_updated_at?: number } };
  const bitcoin = body.bitcoin;
  if (typeof bitcoin?.usd !== "number") throw new HttpError("Market provider returned no bitcoin price", 502, "delivery_failed");
  return {
    provider: "CoinGecko",
    attribution: "https://www.coingecko.com/en/api",
    coinId: "bitcoin",
    vsCurrency: "usd",
    usd: bitcoin.usd,
    usdMarketCap: bitcoin.usd_market_cap ?? null,
    usd24hVol: bitcoin.usd_24h_vol ?? null,
    usd24hChange: bitcoin.usd_24h_change ?? null,
    lastUpdatedAt: bitcoin.last_updated_at ?? null,
    fetchedAt: new Date().toISOString(),
    disclaimer: "Market data is not investment advice. SETTLARK does not guarantee a refund if delivery fails after a confirmed vault payment.",
  };
}
function txFor(row: Quote) {
  if (row.epoch === null || row.deadline === null) throw new HttpError("Prepare this quote before signing", 409, "not_prepared");
  return {
    to: address(row.vault), from: address(row.agent), chainId: row.chainId, value: "0",
    data: encodeFunctionData({
      abi: agentVaultAbi, functionName: "pay",
      args: [address(row.owner), address(row.recipient), BigInt(row.amount), row.paymentRef as Hex, BigInt(row.epoch), BigInt(row.deadline)],
    }),
  };
}
async function lookup(id: string, credentialId: string) {
  if (!UUID.test(id)) throw new HttpError("Unknown quote", 404, "quote");
  const [row] = await db().select().from(schema.agentPayQuotes)
    .where(and(eq(schema.agentPayQuotes.id, id), eq(schema.agentPayQuotes.credentialId, credentialId))).limit(1);
  if (!row) throw new HttpError("Unknown quote", 404, "quote");
  return row;
}
function requireMatch(row: Quote, config: ReturnType<typeof activeConfig>) {
  if (row.chainId !== config.chainId || row.vault !== config.vault || row.token !== config.token || row.recipient !== config.seller)
    throw new HttpError("This quote's payment configuration is no longer enabled", 409, "configuration_changed");
}

async function chainClient(config: ReturnType<typeof activeConfig>) {
  const client = publicClientFor(config.chainId, process.env.RPC_URL);
  if (await client.getChainId() !== config.chainId) throw new HttpError("Wrong Agent Pay RPC chain", 503, "rpc_chain");
  const block = await client.getBlock({ blockTag: "latest" });
  const [token, tokenCode, decimals] = await Promise.all([
    client.readContract({ abi: agentVaultAbi, address: config.vault, functionName: "token", blockNumber: block.number }),
    client.getCode({ address: config.token, blockNumber: block.number }),
    client.readContract({ abi: erc20Abi, address: config.token, functionName: "decimals", blockNumber: block.number }),
  ]);
  if (getAddress(token) !== config.token || !tokenCode || tokenCode === "0x" || decimals !== TUSD8_DECIMALS) {
    throw new HttpError("Vault token could not be verified", 503, "vault_token");
  }
  return { client, block };
}

async function readBudget(config: ReturnType<typeof activeConfig>, owner: Address, agent: Address, recipient: Address) {
  const { client, block } = await chainClient(config);
  const opts = { address: config.vault, abi: agentVaultAbi, blockNumber: block.number } as const;
  const [frozen, balance, policy, remaining, allowed] = await Promise.all([
    client.readContract({ ...opts, functionName: "frozen", args: [owner] }),
    client.readContract({ ...opts, functionName: "balanceOfOwner", args: [owner] }),
    client.readContract({ ...opts, functionName: "getPolicy", args: [owner, agent] }),
    client.readContract({ ...opts, functionName: "remaining", args: [owner, agent] }),
    client.readContract({ ...opts, functionName: "allowed", args: [owner, agent, recipient] }),
  ]);
  const [epoch, expiry, perPayment, aggregateCap, dailyCap, spent, active] = policy;
  return { block, frozen, balance, allowed, epoch, expiry, perPayment, aggregateCap, dailyCap, spent, active, remaining };
}

async function prepare(row: Quote, config: ReturnType<typeof activeConfig>) {
  if (row.verifiedAt || Date.now() >= row.expiresAt.getTime()) throw new HttpError("Quote is expired or already settled", 409, "state");
  const { block, frozen, balance, allowed, epoch, expiry, perPayment, aggregateCap, spent, active, remaining } =
    await readBudget(config, address(row.owner), address(row.agent), address(row.recipient));
  const amount = BigInt(row.amount);
  if (frozen || !active || expiry <= block.timestamp || !allowed || amount > balance || amount > perPayment || amount > remaining || spent + amount > aggregateCap)
    throw new HttpError("Agent payment is blocked by the current vault policy, balance or recipient list", 409, "vault_policy");
  if (row.epoch !== null && BigInt(row.epoch) !== epoch) throw new HttpError("The vault policy changed; request a fresh quote", 409, "policy_changed");
  const expires = BigInt(Math.floor(row.expiresAt.getTime() / 1000));
  const deadline = expiry < expires ? expiry : expires;
  if (deadline <= block.timestamp) throw new HttpError("Quote expired", 409, "state");
  const [updated] = await db().update(schema.agentPayQuotes).set({ epoch: epoch.toString(), deadline: deadline.toString() })
    .where(and(eq(schema.agentPayQuotes.id, row.id), isNull(schema.agentPayQuotes.epoch), isNull(schema.agentPayQuotes.verifiedAt))).returning();
  const prepared = updated ?? await lookup(row.id, row.credentialId);
  if (prepared.verifiedAt || prepared.epoch !== epoch.toString() || prepared.deadline === null || BigInt(prepared.deadline) <= block.timestamp)
    throw new HttpError("The quote is no longer available for preparation", 409, "state");
  return { ...view(prepared), transaction: txFor(prepared), paymentRef: prepared.paymentRef, epoch: prepared.epoch, deadline: prepared.deadline };
}

async function confirm(row: Quote, hash: Hex, config: ReturnType<typeof activeConfig>) {
  if (row.verifiedAt) {
    if (row.txHash !== hash) throw new HttpError("This quote is already settled", 409, "state");
    return respond(receipt(row, await persistDelivery(row)));
  }
  const expected = txFor(row);
  const { client, block } = await chainClient(config);
  const info = await client.getTransactionReceipt({ hash }).catch((e: Error) => {
    if (e.name === "TransactionReceiptNotFoundError") return null;
    throw e;
  });
  if (!info) return respond({ status: "confirming", confirmations: "0", required: FINALITY_BLOCKS.toString() }, 202);
  if (info.status !== "success" || info.transactionHash.toLowerCase() !== hash) throw new HttpError("Payment transaction was not successful", 409, "transaction");
  const confirmations = block.number >= info.blockNumber ? block.number - info.blockNumber : 0n;
  if (confirmations < FINALITY_BLOCKS) return respond({ status: "confirming", confirmations: confirmations.toString(), required: FINALITY_BLOCKS.toString() }, 202);
  const [canonical, tx] = await Promise.all([client.getBlock({ blockNumber: info.blockNumber }), client.getTransaction({ hash })]);
  if (canonical.hash !== info.blockHash || tx.blockHash !== canonical.hash || canonical.timestamp >= BigInt(row.deadline!) ||
      tx.hash.toLowerCase() !== hash || tx.from.toLowerCase() !== expected.from.toLowerCase() ||
      tx.to?.toLowerCase() !== expected.to.toLowerCase() || tx.value !== 0n || tx.input.toLowerCase() !== expected.data.toLowerCase()) {
    throw new HttpError("Transaction does not match the prepared payment on the canonical chain", 409, "transaction");
  }
  let matched = 0;
  for (const log of info.logs) {
    if (log.address.toLowerCase() !== config.vault.toLowerCase() || log.removed || log.transactionHash !== info.transactionHash || log.blockHash !== canonical.hash) continue;
    const event = (() => { try { return decodeEventLog({ abi: agentVaultAbi, data: log.data, topics: log.topics, eventName: "AgentPaid" }); } catch { return null; } })();
    if (event && event.args.paymentRef.toLowerCase() === row.paymentRef && event.args.owner.toLowerCase() === row.owner.toLowerCase() &&
        event.args.agent.toLowerCase() === row.agent.toLowerCase() && event.args.recipient.toLowerCase() === row.recipient.toLowerCase() &&
        event.args.amount === BigInt(row.amount) && event.args.epoch === BigInt(row.epoch!)) matched++;
  }
  if (matched !== 1) throw new HttpError("Required AgentPaid event was not found", 409, "event");
  const [settled] = await db().update(schema.agentPayQuotes).set({
    txHash: hash, blockNumber: info.blockNumber.toString(), blockHash: info.blockHash, verifiedAt: new Date(),
  }).where(and(eq(schema.agentPayQuotes.id, row.id), isNull(schema.agentPayQuotes.verifiedAt))).returning();
  const confirmed = settled ?? await lookup(row.id, row.credentialId);
  if (confirmed.txHash !== hash || !confirmed.verifiedAt) throw new HttpError("This quote is already settled", 409, "state");
  return respond(receipt(confirmed, await persistDelivery(confirmed)));
}

export async function handleAgentPay(request: Request, path: string[]): Promise<Response> {
  const [route, id] = path;
  if (path.length > 2) throw new HttpError("Unknown Agent Pay route", 404, "not_found");
  if (request.method === "GET" && route === "config" && !id) return respond(publicConfig());
  if (request.method === "GET" && route === "ready" && !id) {
    const config = publicConfig();
    let rpc = "unknown";
    let tokenDecimals: number | null = null;
    try {
      const client = publicClientFor(config.chainId, process.env.RPC_URL);
      if ((await client.getChainId()) !== config.chainId) rpc = "wrong_chain";
      else {
        rpc = "ok";
        tokenDecimals = Number(await client.readContract({ abi: erc20Abi, address: config.token, functionName: "decimals" }));
      }
    } catch {
      rpc = "unavailable";
    }
    const ready = Boolean(config.enabled && rpc === "ok" && tokenDecimals === TUSD8_DECIMALS && config.vault);
    return respond({
      configured: Boolean(config.vault),
      enabled: config.enabled,
      ready,
      chainId: config.chainId,
      token: config.token,
      vault: config.vault,
      rpc,
      tokenDecimals,
      mcp: { hosted: true, path: "/api/mcp", transport: "streamable-http", signs: false, auth: "private_bearer" },
      signer: { hosted: false, code: "SIGNER_REQUIRED" },
    });
  }
  if (request.method === "GET" && route === "quotes" && !id) {
    const config = activeConfig();
    const credential = await bearer(request, config.chainId);
    const rows = await db().select({
      id: schema.agentPayQuotes.id,
      serviceId: schema.agentPayQuotes.serviceId,
      amount: schema.agentPayQuotes.amount,
      txHash: schema.agentPayQuotes.txHash,
      verifiedAt: schema.agentPayQuotes.verifiedAt,
      expiresAt: schema.agentPayQuotes.expiresAt,
      recipient: schema.agentPayQuotes.recipient,
    }).from(schema.agentPayQuotes).where(eq(schema.agentPayQuotes.credentialId, credential.id))
      .orderBy(desc(schema.agentPayQuotes.expiresAt)).limit(50);
    return respond({ quotes: rows.map((row) => ({ ...row, explorer: row.txHash ? explorerTx(config.chainId, row.txHash as Hex) : null })) });
  }
  if (request.method === "GET" && route === "services" && !id) {
    const config = publicConfig();
    return respond({
      services: config.enabled
        ? CATALOG.map((service) => ({
            id: service.id,
            name: service.name,
            description: service.description,
            amount: service.amount.toString(),
            recipient: address(process.env.AGENT_PAY_SELLER_ADDRESS),
            category: service.category,
            rail: "vault_direct",
            maxDisplayTusd8: "0.01",
          }))
        : [],
    });
  }

  if (route === "credentials") {
    const session = request.method === "GET" ? await requireUser(request) : await requireCsrf(request);
    const owner = await sessionWallet(session.userId);
    await rateLimit(request, "auth.verify", `agent-pay:${session.userId}`);
    const config = request.method === "POST" ? activeConfig() : publicConfig();
    const scope = and(eq(schema.agentPayCredentials.userId, session.userId), eq(schema.agentPayCredentials.owner, owner), eq(schema.agentPayCredentials.chainId, config.chainId));
    if (request.method === "GET" && !id) {
      const rows = await db().select({
        id: schema.agentPayCredentials.id, owner: schema.agentPayCredentials.owner, agent: schema.agentPayCredentials.agent,
        expiresAt: schema.agentPayCredentials.expiresAt, revokedAt: schema.agentPayCredentials.revokedAt,
      }).from(schema.agentPayCredentials).where(scope).orderBy(desc(schema.agentPayCredentials.createdAt)).limit(50);
      return respond({ credentials: rows });
    }
    if (request.method === "POST" && !id) {
      const body = await bodyFrom(request);
      if (body.owner !== undefined && address(textField(body, "owner", 42)) !== owner) {
        throw new HttpError("Switch to the verified owner wallet before issuing a credential", 409, "owner_changed");
      }
      const agent = address(textField(body, "agent", 42));
      if (agent === owner) throw new HttpError("Use a separate wallet for the agent", 400, "agent");
      const token = `sl_agent_${randomToken(32)}`;
      const expiresAt = new Date(Date.now() + CREDENTIAL_TTL);
      const [created] = await db().insert(schema.agentPayCredentials).values({ userId: session.userId, owner, agent, chainId: config.chainId, tokenHash: sha256(token), expiresAt })
        .returning({ id: schema.agentPayCredentials.id });
      return respond({ id: created!.id, token, owner, agent, expiresAt }, 201);
    }
    if (request.method === "DELETE" && id && UUID.test(id)) {
      const [updated] = await db().update(schema.agentPayCredentials).set({ revokedAt: new Date() })
        .where(and(scope, eq(schema.agentPayCredentials.id, id))).returning({ id: schema.agentPayCredentials.id });
      if (!updated) throw new HttpError("Unknown credential", 404, "agent_credential");
      return respond({ revoked: true, chainRevoked: false, note: "Revoke the on-chain wallet policy separately to stop signing directly." });
    }
    throw new HttpError("Unknown Agent Pay credential route", 404, "not_found");
  }

  if (request.method === "GET" && route === "budget" && !id) {
    const config = activeConfig();
    const credential = await bearer(request, config.chainId);
    await rateLimit(request, "payments.confirm", `agent-pay-budget:${credential.userId}`);
    const owner = address(credential.owner), agent = address(credential.agent);
    const b = await readBudget(config, owner, agent, config.seller);
    return respond({
      owner, agent, chainId: config.chainId, token: config.token, vault: config.vault, recipient: config.seller,
      blockNumber: b.block.number.toString(), balance: b.balance.toString(), frozen: b.frozen, allowed: b.allowed,
      epoch: b.epoch.toString(), expiry: b.expiry.toString(), perPayment: b.perPayment.toString(), aggregateCap: b.aggregateCap.toString(),
      dailyCap: b.dailyCap.toString(), spent: b.spent.toString(), active: b.active, remaining: b.remaining.toString(),
    });
  }

  if (request.method === "GET" && route === "receipt" && id && UUID.test(id)) {
    const config = publicConfig();
    if (request.headers.has("authorization")) {
      const row = await lookup(id, (await bearer(request, config.chainId)).id);
      return respond(receipt(row, row.verifiedAt ? await persistDelivery(row) : undefined));
    }
    const session = await requireUser(request);
    const owner = await sessionWallet(session.userId);
    const [row] = await db().select({ quote: schema.agentPayQuotes }).from(schema.agentPayQuotes)
      .innerJoin(schema.agentPayCredentials, eq(schema.agentPayQuotes.credentialId, schema.agentPayCredentials.id))
      .where(and(eq(schema.agentPayQuotes.id, id), eq(schema.agentPayQuotes.owner, owner), eq(schema.agentPayQuotes.chainId, config.chainId),
        eq(schema.agentPayCredentials.userId, session.userId))).limit(1);
    if (!row) throw new HttpError("Unknown quote", 404, "quote");
    return respond(receipt(row.quote, row.quote.verifiedAt ? await persistDelivery(row.quote) : undefined));
  }

  if (request.method !== "POST" || id || !["quote", "prepare", "verify"].includes(route ?? "")) throw new HttpError("Unknown Agent Pay route", 404, "not_found");
  const config = activeConfig();
  const credential = await bearer(request, config.chainId);
  await rateLimit(request, route === "verify" ? "payments.confirm" : "orders.plan", `agent-pay:${credential.userId}`);
  const body = await bodyFrom(request);
  if (route === "quote") {
    const serviceId = textField(body, "serviceId", 40);
    const listed = CATALOG.find((service) => service.id === serviceId);
    if (!listed) throw new HttpError("Unknown service", 404, "service");
    // Exact UTF-8 text bytes are hashed; no URLs are fetched or accepted as service endpoints.
    const input = body.input;
    if (typeof input !== "string" || !input.trim() || Buffer.byteLength(input) > 4_096) throw new HttpError("Nonempty input up to 4096 UTF-8 bytes is required", 400, "input");
    if (serviceId === BITCOIN) {
      let parsed: { coinId?: string; vsCurrency?: string };
      try { parsed = JSON.parse(input) as { coinId?: string; vsCurrency?: string }; } catch { throw new HttpError("bitcoin-market input must be JSON {coinId,vsCurrency}", 400, "input"); }
      if (parsed.coinId !== "bitcoin" || parsed.vsCurrency !== "usd") {
        throw new HttpError("Only coinId bitcoin and vsCurrency usd are sold", 400, "input");
      }
    }
    const key = textField(body, "idempotencyKey", 80);
    if (!/^[\w-]{8,80}$/.test(key)) throw new HttpError("Use an 8–80 character idempotency key", 400, "idempotency");
    const inputHash = sha256(input);
    const [created] = await db().insert(schema.agentPayQuotes).values({
      credentialId: credential.id, serviceId, idempotencyKey: key, inputHash,
      chainId: config.chainId, token: config.token, vault: config.vault, owner: credential.owner, agent: credential.agent,
      recipient: config.seller, amount: AMOUNT.toString(), paymentRef: `0x${randomBytes(32).toString("hex")}`, expiresAt: new Date(Date.now() + TTL),
    }).onConflictDoNothing({ target: [schema.agentPayQuotes.credentialId, schema.agentPayQuotes.idempotencyKey] }).returning();
    const row = created ?? (await db().select().from(schema.agentPayQuotes)
      .where(and(eq(schema.agentPayQuotes.credentialId, credential.id), eq(schema.agentPayQuotes.idempotencyKey, key))).limit(1))[0];
    if (!row || row.inputHash !== inputHash || row.serviceId !== serviceId) throw new HttpError("Idempotency key belongs to another request", 409, "idempotency");
    requireMatch(row, config);
    return respond(view(row), created ? 201 : 200);
  }
  const row = await lookup(textField(body, "quoteId", 36), credential.id);
  requireMatch(row, config);
  if (route === "prepare") return respond(await prepare(row, config));
  const suppliedHash = textField(body, "txHash", 66).toLowerCase();
  if (!HASH.test(suppliedHash)) throw new HttpError("A transaction hash is required", 400, "transaction");
  return confirm(row, suppliedHash as Hex, config);
}

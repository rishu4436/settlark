import { createPublicClient, http, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chainById } from "@settlark/chain";
import { requireSigner, submitLegacyCall } from "./chainTx.js";
import { decryptSecret } from "./crypto.js";
import type { Sql } from "./db.js";
import type { Env } from "./env.js";
import { PermanentJobError } from "./errors.js";
import type { JobRow } from "./jobs.js";
import { jobPayload } from "./jobs.js";
import { viemChainPort } from "./execute/chainPort.js";
import { executeOrder, type ExecOrderRow, type ExecutorDeps, type ProviderRecord } from "./execute/executor.js";
import { httpTransport } from "@settlark/agent";

export const ORDER_COLUMNS = `id, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id, order_key, plan, payer_address,
  agent_address, org_id, workflow_version_id, plan_hash, recipients_hash, workflow_hash`;

export async function loadOrder(sql: Sql, orderId: string): Promise<ExecOrderRow | null> {
  const rows = await sql.unsafe<ExecOrderRow[]>(`select ${ORDER_COLUMNS} from orders where id = $1`, [orderId]);
  return rows[0] ?? null;
}

export function providerLookup(sql: Sql, encryptionKey: string): ExecutorDeps["provider"] {
  return async (providerId) => {
    if (!/^[0-9a-f-]{36}$/i.test(providerId)) return null;
    const rows = await sql<{ id: string; endpoint: string | null; payout_address: string; active: boolean; ciphertext: string | null }[]>`
      select p.id, p.endpoint, p.payout_address, p.active,
        (select s.ciphertext from provider_secrets s where s.provider_id = p.id order by s.created_at desc limit 1) as ciphertext
      from providers p where p.id = ${providerId}
    `;
    const row = rows[0];
    if (!row?.endpoint || !row.ciphertext) return null;
    if (!encryptionKey) throw new Error("ENCRYPTION_KEY is not configured");
    const record: ProviderRecord = { id: row.id, endpoint: row.endpoint, payoutAddress: row.payout_address, active: row.active, secret: decryptSecret(encryptionKey, row.ciphertext) };
    return record;
  };
}

/** Production wiring: key-held signer (WORKER_SIGNER_KEY from the host secret store), configured RPC, SSRF transport. */
export async function handleAgent(sql: Sql, env: Env, job: JobRow): Promise<string> {
  const orderId = jobPayload(job).orderId;
  if (typeof orderId !== "string") throw new PermanentJobError("agent job has no order");
  const order = await loadOrder(sql, orderId);
  if (!order) throw new PermanentJobError("order not found");
  if (!env.escrow) throw new PermanentJobError("ESCROW_ADDRESS is not configured");
  const key = requireSigner(env, order.chain_id);
  const chain = chainById(order.chain_id);
  if (!chain) throw new PermanentJobError("chain not enabled");
  const client = createPublicClient({ chain, transport: http(env.rpcUrl, { timeout: 20_000 }) }) as PublicClient;
  const escrow = env.escrow;
  const deps: ExecutorDeps = {
    sql,
    chain: viemChainPort({
      client,
      chainId: order.chain_id,
      escrow,
      agent: privateKeyToAccount(key).address,
      send: (intentKey, data, escrowOrder) =>
        submitLegacyCall(sql, env, { chainId: order.chain_id, intentKey, to: escrow, data, escrowOrder, payload: { kind: "escrow.settle", orderId: order.id } }),
    }),
    transport: httpTransport({ allowLoopback: env.settlarkEnv === "development" }),
    provider: providerLookup(sql, env.encryptionKey),
  };
  const result = await executeOrder(deps, order);
  if (result.state === "settlement_submitted") return `settlement ${result.txHash ?? "observed"}; indexer records SETTLED after finality`;
  if (result.state === "failed") return `order failed safely: ${result.reason}`;
  if (result.state === "expired") return "order too close to expiry; not executing";
  return `order already ${result.status}`;
}

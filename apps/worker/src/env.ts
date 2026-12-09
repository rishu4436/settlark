import { getAddress, isAddress, type Address } from "viem";
import { hostname } from "node:os";

export type Env = {
  databaseUrl: string;
  chainId: number;
  rpcUrl: string;
  settlarkEnv: string;
  workerId: string;
  pollMs: number;
  checkout: Address | null;
  escrow: Address | null;
  claimEscrow: Address | null;
  batchPayout: Address | null;
  subscription: Address | null;
  signerKey: string;
  encryptionKey: string;
  payrollExecution: boolean;
  subscriptionExecution: boolean;
  webhookAllowLoopback: boolean;
  startBlock: number | null;
};

function optionalAddress(name: string): Address | null {
  const value = process.env[name]?.trim();
  if (!value) return null;
  if (!isAddress(value)) throw new Error(`${name} is not an address`);
  return getAddress(value);
}

function startBlock(): number | null {
  const raw = process.env.INDEXER_START_BLOCK ?? process.env.DEPLOY_BLOCK;
  if (raw == null || raw.trim() === "") return null;
  if (!/^\d+$/.test(raw.trim())) throw new Error("DEPLOY_BLOCK must be a non-negative integer");
  return Number(raw.trim());
}

export function readEnv(): Env {
  const chainId = Number(process.env.CHAIN_ID ?? 44005);
  if (!Number.isInteger(chainId)) throw new Error("CHAIN_ID is invalid");
  const poll = Number(process.env.WORKER_POLL_MS ?? 5000);
  const settlarkEnv = process.env.SETTLARK_ENV ?? "production";
  return {
    databaseUrl: process.env.DATABASE_URL?.trim() ?? "",
    chainId,
    rpcUrl: process.env.RPC_URL?.trim() || "https://rpc-test.qday.info",
    settlarkEnv,
    workerId: process.env.WORKER_ID?.trim() || `worker-${hostname()}-${process.pid}`,
    pollMs: Number.isFinite(poll) && poll >= 250 ? poll : 5000,
    checkout: optionalAddress("CHECKOUT_ADDRESS"),
    escrow: optionalAddress("ESCROW_ADDRESS"),
    claimEscrow: optionalAddress("CLAIM_ESCROW_ADDRESS"),
    batchPayout: optionalAddress("BATCH_PAYOUT_ADDRESS"),
    subscription: optionalAddress("SUBSCRIPTION_ADDRESS"),
    signerKey: process.env.WORKER_SIGNER_KEY?.trim() ?? "",
    encryptionKey: process.env.ENCRYPTION_KEY?.trim() ?? "",
    payrollExecution: process.env.PAYROLL_EXECUTION === "true",
    subscriptionExecution: process.env.SUBSCRIPTION_EXECUTION === "true",
    webhookAllowLoopback: process.env.WEBHOOK_ALLOW_LOOPBACK === "true" && settlarkEnv === "development",
    startBlock: startBlock(),
  };
}

export function assertHttpsRpc(url: string, settlarkEnv: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("RPC_URL is not a URL");
  }
  if (parsed.protocol === "https:") return;
  const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1";
  if (parsed.protocol === "http:" && loopback && settlarkEnv === "development") return;
  throw new Error("Indexer only polls HTTPS RPC endpoints");
}

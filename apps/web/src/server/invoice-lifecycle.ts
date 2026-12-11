/**
 * Invoice lifecycle against the Checkout contract. The database follows the chain, never the other way round:
 *
 *   draft --(creator signs Checkout.create)--> publishing --(terms read back from chain match)--> issued
 *   issued --(creator signs Checkout.cancel)--> cancelling --(cancelled read at a final block)--> cancelled
 *   issued | cancelling | publishing --(paid read at a final block / verified Paid event)--> paid
 *
 * Every step is idempotent and recoverable: syncInvoice() re-reads the chain and moves a stuck "publishing" or
 * "cancelling" row forward (or back, when its transaction reverted or was dropped).
 */
import { and, eq } from "drizzle-orm";
import { decodeEventLog, decodeFunctionData, getAddress, type Address, type Hex, type PublicClient } from "viem";
import { invoiceTransitionAllowed, type InvoiceState } from "@settlark/core";
import { checkoutAbi, FINALITY_BLOCKS, publicClientFor } from "@settlark/chain";
import { getDb, schema } from "@settlark/db";
import { HttpError } from "./http";
import { requireContract } from "./onchain";
import { creditMission, GENESIS_SEASON, SANDBOX_SEASON } from "./rewards";

export const OPEN_PAYER: Address = "0x0000000000000000000000000000000000000000";
/** A submitted tx that the RPC still cannot find after this long is treated as dropped. */
export const DROPPED_AFTER_MS = 15 * 60 * 1000;

export type InvoiceRow = typeof schema.invoices.$inferSelect;

export type OnchainInvoice = {
  registered: boolean;
  merchant: Address;
  expectedPayer: Address;
  amount: bigint;
  expiry: bigint;
  termsHash: Hex;
  payer: Address;
  paid: boolean;
  cancelled: boolean;
};

function db() {
  return getDb();
}

let clientOverride: PublicClient | null = null;
/** Tests point the lifecycle at a local anvil client. */
export function setLifecycleClient(client: PublicClient | null) {
  clientOverride = client;
}

export function checkoutClient(): { client: PublicClient; checkout: Address; chainId: number } {
  const contract = requireContract("checkout");
  return { client: clientOverride ?? publicClientFor(contract.chainId, process.env.RPC_URL), checkout: contract.address, chainId: contract.chainId };
}

export async function readOnchainInvoice(paymentId: Hex, blockNumber?: bigint): Promise<OnchainInvoice> {
  const { client, checkout } = checkoutClient();
  const row = (await client.readContract({ address: checkout, abi: checkoutAbi, functionName: "invoices", args: [paymentId], blockNumber })) as readonly [Address, Address, bigint, bigint, Hex, Address, boolean, boolean];
  return {
    registered: row[0] !== OPEN_PAYER,
    merchant: getAddress(row[0]),
    expectedPayer: getAddress(row[1]),
    amount: row[2],
    expiry: row[3],
    termsHash: row[4],
    payer: getAddress(row[5]),
    paid: row[6],
    cancelled: row[7],
  };
}

/** The wallet the invoice is bound to on chain: the named payer, or OPEN_PAYER for "anyone with the link". */
export function boundPayer(row: Pick<InvoiceRow, "expectedPayer">): Address {
  return row.expectedPayer ? getAddress(row.expectedPayer) : OPEN_PAYER;
}

/** Which fields of the on-chain record disagree with ours. Empty = the chain holds exactly our terms. */
export function termsMismatches(row: InvoiceRow, chain: OnchainInvoice, publishExpiry: string): string[] {
  const out: string[] = [];
  if (!row.creatorAddress || chain.merchant !== getAddress(row.creatorAddress)) out.push("merchant");
  if (chain.amount !== BigInt(row.amount)) out.push("amount");
  if (!row.termsHash || chain.termsHash.toLowerCase() !== row.termsHash.toLowerCase()) out.push("terms");
  if (chain.expectedPayer !== boundPayer(row)) out.push("payer binding");
  // Expiry is not part of the terms hash; wallet-first sends use publishExpiry, Studio lets the merchant pick one.
  // It only has to leave the invoice payable.
  if (chain.expiry <= BigInt(Math.floor(Date.now() / 1000))) out.push("expiry");
  void publishExpiry;
  return out;
}

async function setState(row: InvoiceRow, to: InvoiceState, patch: Partial<InvoiceRow> = {}): Promise<InvoiceRow> {
  if (!invoiceTransitionAllowed(row.status, to)) throw new HttpError(`Invoice cannot move from ${row.status} to ${to}`, 409, "state");
  // Compare-and-set on the status we read, so concurrent syncs cannot double-apply.
  const [next] = await db().update(schema.invoices).set({ ...patch, status: to }).where(and(eq(schema.invoices.id, row.id), eq(schema.invoices.status, row.status))).returning();
  if (next) return next;
  const [fresh] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, row.id)).limit(1);
  return fresh ?? row;
}

/** First invoice that really reached the chain earns "first_issued_invoice" for the workspace owner. Best effort and idempotent. */
async function awardFirstIssued(row: InvoiceRow): Promise<void> {
  try {
    const [org] = await db().select({ ownerId: schema.organizations.ownerId }).from(schema.organizations).where(eq(schema.organizations.id, row.orgId)).limit(1);
    if (!org) return;
    await creditMission({
      userId: org.ownerId, mission: "first_issued_invoice", eventKey: `invoice:${row.id}`,
      seasonId: row.chainId === 44005 ? GENESIS_SEASON : SANDBOX_SEASON,
    });
  } catch {
    // A rewards failure must never block publishing an invoice.
  }
}

type TxCheck = { from: Address; fn: "create" | "cancel" | "pay"; args: readonly unknown[] };

/** A submitted transaction must be a call from `from` to the configured Checkout with the expected function. */
export async function inspectSubmittedTx(txHash: Hex): Promise<TxCheck | null> {
  const { client, checkout } = checkoutClient();
  const tx = await client.getTransaction({ hash: txHash }).catch(() => null);
  if (!tx) return null;
  if (!tx.to || getAddress(tx.to) !== checkout) throw new HttpError("That transaction is not a call to the SETTLARK Checkout contract", 422, "wrong_contract");
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: checkoutAbi, data: tx.input });
  } catch {
    throw new HttpError("Could not decode that transaction", 422, "undecodable");
  }
  if (decoded.functionName !== "create" && decoded.functionName !== "cancel" && decoded.functionName !== "pay") throw new HttpError("Unexpected Checkout call", 422, "wrong_function");
  return { from: getAddress(tx.from), fn: decoded.functionName, args: (decoded.args ?? []) as readonly unknown[] };
}

type ReceiptState = { state: "missing" } | { state: "reverted"; blockNumber: bigint } | { state: "success"; blockNumber: bigint; logs: { eventName: string; args: Record<string, unknown> }[] };

async function receiptOf(txHash: Hex): Promise<ReceiptState> {
  const { client, checkout } = checkoutClient();
  const receipt = await client.getTransactionReceipt({ hash: txHash }).catch(() => null);
  if (!receipt) return { state: "missing" };
  if (receipt.status !== "success") return { state: "reverted", blockNumber: receipt.blockNumber };
  const logs = receipt.logs
    .filter((l) => getAddress(l.address) === checkout)
    .flatMap((l) => {
      try {
        const d = decodeEventLog({ abi: checkoutAbi, data: l.data, topics: l.topics });
        return [{ eventName: d.eventName as string, args: d.args as unknown as Record<string, unknown> }];
      } catch {
        return [];
      }
    });
  return { state: "success", blockNumber: receipt.blockNumber, logs };
}

function stale(at: Date | null | undefined): boolean {
  return !at || Date.now() - new Date(at).getTime() > DROPPED_AFTER_MS;
}

/** Record that the creator's wallet broadcast Checkout.create for this invoice. draft -> publishing. */
export async function markPublishing(row: InvoiceRow, txHash: Hex): Promise<InvoiceRow> {
  if (row.status === "publishing" && row.publishTxHash?.toLowerCase() === txHash.toLowerCase()) return row;
  if (row.status !== "draft" && row.status !== "publishing") return row;
  const tx = await inspectSubmittedTx(txHash);
  if (tx) {
    if (tx.fn !== "create" || tx.from !== getAddress(row.creatorAddress!)) throw new HttpError("That transaction is not this invoice's publication", 422, "wrong_tx");
    const [ref, expectedPayer] = tx.args as [Hex, Address];
    if (ref.toLowerCase() !== row.paymentRef?.toLowerCase()) throw new HttpError("That transaction publishes a different invoice", 422, "wrong_tx");
    if (getAddress(expectedPayer) !== boundPayer(row)) throw new HttpError("That transaction binds a different payer wallet", 422, "wrong_payer");
  }
  return setState(row, "publishing", { publishTxHash: txHash, publishSubmittedAt: new Date(), lastSyncError: null });
}

/** Record that the creator's wallet broadcast Checkout.cancel. issued -> cancelling. */
export async function markCancelling(row: InvoiceRow, txHash: Hex): Promise<InvoiceRow> {
  if (row.status === "cancelling" && row.cancelTxHash?.toLowerCase() === txHash.toLowerCase()) return row;
  if (row.status !== "issued" && row.status !== "cancelling") throw new HttpError("Only a sent, unpaid invoice can be cancelled on chain", 409, "state");
  const tx = await inspectSubmittedTx(txHash);
  if (tx) {
    if (tx.fn !== "cancel" || tx.from !== getAddress(row.creatorAddress!)) throw new HttpError("That transaction is not this invoice's cancellation", 422, "wrong_tx");
    if (String(tx.args[0]).toLowerCase() !== row.paymentId?.toLowerCase()) throw new HttpError("That transaction cancels a different invoice", 422, "wrong_tx");
  }
  return setState(row, "cancelling", { cancelTxHash: txHash, cancelSubmittedAt: new Date(), lastSyncError: null });
}

/** A payer's submitted pay tx, recorded so the merchant sees "payment pending" and the payer can resume. */
export async function markPaymentSubmitted(row: InvoiceRow, txHash: Hex): Promise<InvoiceRow> {
  if (row.status !== "issued" && row.status !== "cancelling") return row;
  const tx = await inspectSubmittedTx(txHash);
  if (!tx) throw new HttpError("The network does not know that transaction yet; try again in a few seconds", 409, "unknown_tx");
  if (tx.fn !== "pay" || String(tx.args[0]).toLowerCase() !== row.paymentId?.toLowerCase()) throw new HttpError("That transaction pays a different invoice", 422, "wrong_tx");
  const [next] = await db().update(schema.invoices).set({ pendingPayTxHash: txHash, pendingPaySubmittedAt: new Date() }).where(eq(schema.invoices.id, row.id)).returning();
  return next ?? row;
}

export type SyncResult = { invoice: InvoiceRow; changed: boolean; note?: string; onchain?: OnchainInvoice | null };

/**
 * Reconcile one invoice with the chain. Safe to call any number of times by anyone holding the invoice: it only ever
 * moves the row to what the Checkout contract says (paid and cancelled only once final, FINALITY_BLOCKS deep).
 */
export async function syncInvoice(row: InvoiceRow, publishExpiry: string): Promise<SyncResult> {
  if (row.status === "paid" && row.txHash && row.paidByAddress) return { invoice: row, changed: false };
  if (row.status === "cancelled" && (!row.paymentId || row.cancelTxHash || !row.issuedAt)) return { invoice: row, changed: false };
  if (!row.paymentId) return { invoice: row, changed: false };
  const { client } = checkoutClient();
  const head = await client.getBlockNumber();
  const finalBlock = head >= FINALITY_BLOCKS ? head - FINALITY_BLOCKS : 0n;
  const latest = await readOnchainInvoice(row.paymentId as Hex);
  const final = await readOnchainInvoice(row.paymentId as Hex, finalBlock);
  const start = row;

  // 1. Paid (final) wins over everything: chain truth, including a payment that landed before a cancel.
  if (final.paid) {
    let txHash = row.txHash;
    if (!txHash && row.pendingPayTxHash) {
      const r = await receiptOf(row.pendingPayTxHash as Hex);
      if (r.state === "success" && r.logs.some((l) => l.eventName === "Paid" && String(l.args.paymentId).toLowerCase() === row.paymentId!.toLowerCase())) txHash = row.pendingPayTxHash;
    }
    const patch: Partial<InvoiceRow> = { paidByAddress: final.payer, txHash: txHash ?? null, paidAt: row.paidAt ?? new Date(), pendingPayTxHash: null, lastSyncError: null };
    if (row.status === "paid" || row.status === "cancelled") {
      // Already terminal here: fill in attribution, or (cancelled locally, paid on chain) record the chain's truth.
      if (row.status === "cancelled") patch.status = "paid";
      const [next] = await db().update(schema.invoices).set(patch).where(eq(schema.invoices.id, row.id)).returning();
      return { invoice: next ?? row, changed: true, onchain: latest };
    }
    // A draft cannot be paid on chain; anything else that is paid on chain becomes paid here.
    const from = row.status === "draft" ? await setState(row, "issued", { issuedAt: new Date() }) : row;
    return { invoice: await forceState(from, "paid", patch), changed: true, onchain: latest };
  }

  // 2. Cancelled on chain (final).
  if (final.cancelled) {
    if (row.status === "cancelled" && row.cancelTxHash) return { invoice: row, changed: false, onchain: latest };
    const next = row.status === "cancelled"
      ? row
      : await forceState(row.status === "draft" || row.status === "publishing" ? await setState(row, "issued", { issuedAt: row.issuedAt ?? new Date() }) : row, "cancelled", { lastSyncError: null });
    return { invoice: next, changed: next.status !== start.status, onchain: latest };
  }

  // 3. Registered with our exact terms -> issued.
  if (latest.registered && (row.status === "draft" || row.status === "publishing")) {
    const bad = termsMismatches(row, latest, publishExpiry);
    if (bad.length) {
      const note = `On-chain terms differ (${bad.join(", ")}). Cancel this invoice on chain and send a new one.`;
      const [next] = await db().update(schema.invoices).set({ lastSyncError: note }).where(eq(schema.invoices.id, row.id)).returning();
      return { invoice: next ?? row, changed: false, note, onchain: latest };
    }
    const issued = await setState(row, "issued", { issuedAt: new Date(), lastSyncError: null });
    if (issued.status === "issued") await awardFirstIssued(issued);
    return { invoice: issued, changed: true, onchain: latest };
  }

  // 4. Stuck publication: reverted or dropped -> back to draft so the creator can try again.
  if (row.status === "publishing" && !latest.registered) {
    const r = row.publishTxHash ? await receiptOf(row.publishTxHash as Hex) : ({ state: "missing" } as const);
    if (r.state === "reverted" || (r.state === "missing" && stale(row.publishSubmittedAt))) {
      const note = r.state === "reverted" ? "The publish transaction reverted. Nothing was registered; send again." : "The publish transaction was not found on the network (dropped or replaced). Send again.";
      return { invoice: await setState(row, "draft", { publishTxHash: null, publishSubmittedAt: null, lastSyncError: note }), changed: true, note, onchain: latest };
    }
    return { invoice: row, changed: false, note: "Waiting for the publish transaction", onchain: latest };
  }

  // 5. Stuck cancellation: reverted or dropped -> back to issued (still payable).
  if (row.status === "cancelling" && !final.cancelled) {
    const r = row.cancelTxHash ? await receiptOf(row.cancelTxHash as Hex) : ({ state: "missing" } as const);
    if (r.state === "reverted" || (r.state === "missing" && stale(row.cancelSubmittedAt))) {
      const note = r.state === "reverted" ? "The cancel transaction reverted. The invoice is still payable." : "The cancel transaction was not found (dropped or replaced). The invoice is still payable.";
      return { invoice: await setState(row, "issued", { cancelTxHash: null, cancelSubmittedAt: null, lastSyncError: note }), changed: true, note, onchain: latest };
    }
    return { invoice: row, changed: false, note: latest.cancelled ? "Cancelled on chain; waiting for 5 confirmations" : "Waiting for the cancel transaction", onchain: latest };
  }

  // 6. Legacy rows marked issued before publication existed: not on chain, never submitted -> draft.
  if (row.status === "issued" && !latest.registered && !row.publishTxHash) {
    const [next] = await db().update(schema.invoices).set({ status: "draft", issuedAt: null }).where(and(eq(schema.invoices.id, row.id), eq(schema.invoices.status, "issued"))).returning();
    return { invoice: next ?? row, changed: true, note: "Not published on chain yet", onchain: latest };
  }

  // 7. A pending payment that reverted or vanished is cleared so the payer can try again.
  if (row.pendingPayTxHash && !latest.paid) {
    const r = await receiptOf(row.pendingPayTxHash as Hex);
    if (r.state === "reverted" || (r.state === "missing" && stale(row.pendingPaySubmittedAt))) {
      const [next] = await db().update(schema.invoices).set({ pendingPayTxHash: null, pendingPaySubmittedAt: null }).where(eq(schema.invoices.id, row.id)).returning();
      return { invoice: next ?? row, changed: true, note: r.state === "reverted" ? "The payment transaction reverted" : "The payment transaction was dropped", onchain: latest };
    }
  }
  return { invoice: row, changed: false, onchain: latest };
}

/** Terminal states reached from chain truth (paid/cancelled) go through the transition table too. */
async function forceState(row: InvoiceRow, to: "paid" | "cancelled", patch: Partial<InvoiceRow>): Promise<InvoiceRow> {
  return setState(row, to, patch);
}

/** Cancel a draft that never reached the chain (DB-only is correct only here). */
export async function cancelDraft(row: InvoiceRow): Promise<InvoiceRow> {
  if (row.status !== "draft") throw new HttpError("Only a draft can be discarded without a wallet signature", 409, "state");
  if (row.paymentId) {
    const chain = await readOnchainInvoice(row.paymentId as Hex);
    if (chain.registered) throw new HttpError("This invoice is on chain. Cancel it with your wallet.", 409, "onchain_cancel_required");
  }
  return setState(row, "cancelled", {});
}

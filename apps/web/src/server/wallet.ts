/**
 * Wallet-first identity and invoicing: usernames per wallet address, contacts, account defaults, and invoices that are
 * sent to an @username or 0x address and settled through the existing Checkout contract.
 */
import { rewardForPayment } from "./rewards";
import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { erc20Abi, getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import {
  canonicalJson,
  claimMessageValid,
  identityLevel,
  defaultDueDate,
  formatTokenAmount,
  handleChangeAllowed,
  handleClaimMessage,
  HANDLE_CHANGE_COOLDOWN_MS,
  HANDLE_RELEASE_HOLD_MS,
  invoiceDisplayStatus,
  invoiceTotals,
  parseHandleClaimMessage,
  parseRecipientInput,
  parseTokenAmount,
  payerFeeQuote,
  sha256Hex,
  validateHandle,
} from "@settlark/core";
import { checkoutAbi, explorerTx, paymentIdOf, publicClientFor, refOf, TUSD8_ADDRESS } from "@settlark/chain";
import { getDb, schema } from "@settlark/db";
import { HttpError, json, optionalText, readJson, textField } from "./http";
import { requireCsrf, requireUser, readSession } from "./session";
import { requireContract, termsHashOf } from "./onchain";
import { rateLimit } from "./rateLimit";
import { randomToken } from "./crypto";
import { randomBytes } from "node:crypto";
import { boundPayer, cancelDraft, checkoutClient, markCancelling, markPublishing, OPEN_PAYER, syncInvoice } from "./invoice-lifecycle";
import { requestedOrg } from "./authz";
import { can, isRole } from "@settlark/core";

const SUPPORTED_TOKENS = ["tUSD8"] as const;
const DEFAULT_NOTE = "Thanks for working with me! Pay in a couple of taps with your wallet.";

function db() {
  return getDb();
}

function chainId() {
  return Number(process.env.CHAIN_ID ?? 44005);
}

type Session = Awaited<ReturnType<typeof requireUser>>;

/** The signed-in wallet for this chain (primary first). Every wallet-first route acts as this address. */
export async function sessionWallet(userId: string): Promise<Address> {
  const rows = await db()
    .select()
    .from(schema.wallets)
    .where(and(eq(schema.wallets.userId, userId), eq(schema.wallets.chainId, chainId())))
    .orderBy(desc(schema.wallets.isPrimary), schema.wallets.verifiedAt);
  if (!rows[0]) throw new HttpError("Connect a wallet to continue", 409, "no_wallet");
  return getAddress(rows[0].address);
}

/** Wallet-ownership vs business verification per address, for "@name · wallet verified" style labels. */
export async function identitiesFor(addresses: (string | null | undefined)[]): Promise<Record<string, ReturnType<typeof identityLevel>>> {
  const list = [...new Set(addresses.filter((a): a is string => !!a && isAddress(a)).map((a) => getAddress(a)))];
  if (list.length === 0) return {};
  const rows = await db().select().from(schema.usernames).where(inArray(schema.usernames.address, list));
  return Object.fromEntries(rows.map((r) => [r.address, identityLevel(r)]));
}

export function appOrigin(): { domain: string; uri: string } {
  const url = new URL(process.env.APP_ORIGIN ?? "http://localhost:3000");
  return { domain: url.host, uri: url.origin };
}

export async function handlesFor(addresses: (string | null | undefined)[]): Promise<Record<string, string>> {
  const list = [...new Set(addresses.filter((a): a is string => !!a && isAddress(a)).map((a) => getAddress(a)))];
  if (list.length === 0) return {};
  const rows = await db().select().from(schema.usernames).where(inArray(schema.usernames.address, list));
  return Object.fromEntries(rows.map((r) => [r.address, r.handle]));
}

export type Resolved =
  | { kind: "address"; address: Address; handle: string | null }
  | { kind: "username"; address: Address; handle: string }
  | { kind: "unknown_username"; handle: string }
  | { kind: "invalid"; reason: string }
  | { kind: "empty" };

export async function resolveRecipient(raw: string): Promise<Resolved> {
  const parsed = parseRecipientInput(raw);
  if (parsed.kind === "empty") return { kind: "empty" };
  if (parsed.kind === "invalid") return parsed;
  if (parsed.kind === "address") {
    const handle = (await handlesFor([parsed.address]))[parsed.address] ?? null;
    return { kind: "address", address: parsed.address, handle };
  }
  const [row] = await db().select().from(schema.usernames).where(eq(schema.usernames.handle, parsed.handle)).limit(1);
  if (!row) return { kind: "unknown_username", handle: parsed.handle };
  return { kind: "username", address: getAddress(row.address), handle: row.handle };
}

async function claimHandle(address: Address, rawHandle: string, userId: string | null, proof: "signature" | "session") {
  const check = validateHandle(rawHandle);
  if (!check.ok) throw new HttpError(check.reason, 400, "invalid_handle");
  const handle = check.handle;
  const now = Date.now();
  return db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.usernames).where(eq(schema.usernames.address, address)).limit(1);
    if (current?.handle === handle) return { handle, address, changed: false };
    const [taken] = await tx.select().from(schema.usernames).where(eq(schema.usernames.handle, handle)).limit(1);
    if (taken) throw new HttpError("That username is taken", 409, "taken");
    const [hold] = await tx.select().from(schema.usernameReleases).where(eq(schema.usernameReleases.handle, handle)).limit(1);
    if (hold && hold.holdUntil.getTime() > now && hold.previousAddress !== address) {
      throw new HttpError("That username was released recently and is on hold", 409, "held");
    }
    if (hold) await tx.delete(schema.usernameReleases).where(eq(schema.usernameReleases.handle, handle));
    if (current) {
      const allowed = handleChangeAllowed(current.changedAt, now);
      if (!allowed.ok) throw new HttpError(`You can change your username again after ${allowed.nextAt.toISOString().slice(0, 10)}`, 429, "cooldown");
      await tx
        .insert(schema.usernameReleases)
        .values({ handle: current.handle, previousAddress: address, holdUntil: new Date(now + HANDLE_RELEASE_HOLD_MS) })
        .onConflictDoUpdate({ target: schema.usernameReleases.handle, set: { previousAddress: address, holdUntil: new Date(now + HANDLE_RELEASE_HOLD_MS) } });
      const updated = await tx
        .update(schema.usernames)
        .set({ handle, changedAt: new Date(now), proof })
        .where(and(eq(schema.usernames.address, address), eq(schema.usernames.handle, current.handle)))
        .returning()
        .catch(() => []);
      if (updated.length !== 1) throw new HttpError("That username is taken", 409, "taken");
      return { handle, address, changed: true, previous: current.handle };
    }
    const inserted = await tx
      .insert(schema.usernames)
      .values({ address, handle, userId, claimedAt: new Date(now), proof })
      .onConflictDoNothing()
      .returning();
    if (inserted.length !== 1) throw new HttpError("That username is taken", 409, "taken");
    return { handle, address, changed: false };
  });
}

async function profileOf(address: Address) {
  const [name] = await db().select().from(schema.usernames).where(eq(schema.usernames.address, address)).limit(1);
  const [prefs] = await db().select().from(schema.accountPrefs).where(eq(schema.accountPrefs.address, address)).limit(1);
  const last = name?.changedAt ?? null;
  return {
    address,
    handle: name?.handle ?? null,
    claimedAt: name?.claimedAt ?? null,
    changedAt: name?.changedAt ?? null,
    nextChangeAt: last ? new Date(Math.max(Date.now(), last.getTime() + HANDLE_CHANGE_COOLDOWN_MS)).toISOString() : null,
    canChangeNow: last ? handleChangeAllowed(last, Date.now()).ok : true,
    identity: {
      level: identityLevel(name ?? null),
      walletProof: name?.proof ?? null,
      businessVerifiedAt: name?.businessVerifiedAt ?? null,
      businessName: name?.businessName ?? null,
      note: "Your @name proves you control this wallet. It does not verify a real-world business; business review is not available yet.",
    },
    prefs: {
      acceptedTokens: prefs?.acceptedTokens ?? ["tUSD8"],
      defaultNote: prefs?.defaultNote ?? DEFAULT_NOTE,
      senderName: prefs?.senderName ?? "",
      senderDetails: prefs?.senderDetails ?? "",
    },
    supportedTokens: SUPPORTED_TOKENS,
  };
}

/** A personal workspace is created on first send so wallet-only users never see "create an organization". */
async function workspaceFor(request: Request, session: Session, address: Address): Promise<string> {
  const wanted = requestedOrg(request);
  const memberships = await db().select().from(schema.memberships).where(eq(schema.memberships.userId, session.userId));
  const writable = memberships.filter((m) => isRole(m.role) && can(m.role, "commerce.write"));
  if (wanted) {
    const chosen = writable.find((m) => m.orgId === wanted);
    if (!chosen) throw new HttpError("You cannot send invoices from that workspace", 403, "org");
    return chosen.orgId;
  }
  if (writable[0]) return writable[0].orgId;
  const handle = (await handlesFor([address]))[address];
  const name = handle ? `@${handle}` : `${address.slice(0, 6)}…${address.slice(-4)}`;
  const [org] = await db()
    .insert(schema.organizations)
    .values({ name, slug: `w-${address.slice(2, 10).toLowerCase()}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "")}`, ownerId: session.userId })
    .returning();
  await db().insert(schema.memberships).values({ orgId: org!.id, userId: session.userId, role: "owner" });
  await db().insert(schema.auditLog).values({ orgId: org!.id, actorId: session.userId, action: "org.create", target: org!.id });
  return org!.id;
}

function money(value: unknown, field: string): bigint {
  if (typeof value !== "string" && typeof value !== "number") throw new HttpError(`${field} is required`);
  try {
    return parseTokenAmount(String(value).trim());
  } catch {
    throw new HttpError(`${field} is not a valid amount`);
  }
}

type InvoiceRow = typeof schema.invoices.$inferSelect;

export const PUBLISH_GRACE_SECONDS = 90 * 24 * 60 * 60;

export function publishExpiryOf(dueAt: Date | string | null): string {
  const due = dueAt ? new Date(dueAt).getTime() : Date.now() + 30 * 86_400_000;
  return String(Math.floor(due / 1000) + PUBLISH_GRACE_SECONDS);
}

function view(invoice: InvoiceRow, handles: Record<string, string>) {
  const payee = getAddress(invoice.recipient);
  const payer = invoice.payerAddress ? getAddress(invoice.payerAddress) : null;
  const paidBy = invoice.paidByAddress ? getAddress(invoice.paidByAddress) : null;
  return {
    id: invoice.id,
    number: invoice.number,
    status: invoice.status,
    displayStatus: invoiceDisplayStatus(invoice.status, invoice.dueAt, Date.now(), { paymentPending: Boolean(invoice.pendingPayTxHash) }),
    amount: invoice.amount,
    amountDisplay: formatTokenAmount(BigInt(invoice.amount)),
    subtotal: invoice.subtotal ?? invoice.amount,
    discount: invoice.discount,
    taxBps: invoice.taxBps,
    memo: invoice.memo,
    dueAt: invoice.dueAt,
    createdAt: invoice.createdAt,
    issuedAt: invoice.issuedAt,
    paidAt: invoice.paidAt,
    txHash: invoice.txHash,
    explorer: invoice.txHash ? explorerTx(invoice.chainId, invoice.txHash as Hex) : null,
    /** The merchant (payee). */
    from: { address: payee, handle: handles[payee] ?? null },
    /** The intended payer named on the invoice (null for open pay links). */
    to: payer ? { address: payer, handle: handles[payer] ?? null } : null,
    /** The wallet that actually paid, from the canonical Paid event (null until paid). */
    paidBy: paidBy ? { address: paidBy, handle: handles[paidBy] ?? null } : null,
    /** The payer wallet bound on chain: only it can pay. null = anyone with the link. */
    restrictedTo: invoice.expectedPayer ? getAddress(invoice.expectedPayer) : null,
    expectedPayer: boundPayer(invoice),
    detailsPublic: invoice.detailsPublic,
    publicPath: `/invoice/${invoice.publicToken}`,
    paymentId: invoice.paymentId,
    paymentRef: invoice.paymentRef,
    termsHash: invoice.termsHash,
    // On-chain expiry used when the creator publishes the terms: due date + grace, so overdue invoices stay payable.
    publishExpiry: publishExpiryOf(invoice.dueAt),
    publishTxHash: invoice.publishTxHash,
    cancelTxHash: invoice.cancelTxHash,
    pendingPayTxHash: invoice.pendingPayTxHash,
    lastSyncError: invoice.lastSyncError,
    acceptedTokens: invoice.acceptedTokens ?? ["tUSD8"],
    senderName: invoice.senderName,
  };
}

async function views(rows: InvoiceRow[]) {
  const handles = await handlesFor(rows.flatMap((r) => [r.recipient, r.payerAddress, r.paidByAddress]));
  return rows.map((r) => view(r, handles));
}

/** Rows the payer may see: only invoices that actually reached the chain (issued at some point). */
const visibleToPayer = or(
  eq(schema.invoices.status, "issued"),
  eq(schema.invoices.status, "cancelling"),
  eq(schema.invoices.status, "paid"),
  and(eq(schema.invoices.status, "cancelled"), isNotNull(schema.invoices.issuedAt)),
);

async function ownInvoice(id: string, me: Address, role: "creator" | "party"): Promise<InvoiceRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError("Invoice not found", 404, "not_found");
  const [row] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, id)).limit(1);
  const isCreator = row?.creatorAddress === me;
  const isParty = isCreator || row?.payerAddress === me || row?.paidByAddress === me;
  if (!row || (role === "creator" ? !isCreator : !isParty)) throw new HttpError("Invoice not found", 404, "not_found");
  return row;
}

export function onchainView(chain: { registered: boolean; expectedPayer: string; paid: boolean; cancelled: boolean; payer: string; expiry: bigint }) {
  return { registered: chain.registered, restrictedTo: chain.expectedPayer === OPEN_PAYER ? null : chain.expectedPayer, paid: chain.paid, cancelled: chain.cancelled, paidBy: chain.paid ? chain.payer : null, expiry: chain.expiry.toString() };
}

function txHashField(body: Record<string, unknown>): Hex {
  const value = typeof body.txHash === "string" ? body.txHash : "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new HttpError("Invalid transaction hash");
  return value as Hex;
}

export async function handleWallet(request: Request, path: string[], method: string, route: string): Promise<Response | null> {
  // ---- Usernames ----------------------------------------------------------------------------------------------------
  if (method === "GET" && route === "usernames/resolve") {
    await rateLimit(request, "public.read");
    const q = new URL(request.url).searchParams.get("q") ?? "";
    if (q.length > 64) throw new HttpError("Query too long");
    return json(await resolveRecipient(q));
  }

  if (method === "GET" && route === "usernames/check") {
    await rateLimit(request, "public.read");
    const raw = new URL(request.url).searchParams.get("handle") ?? "";
    const check = validateHandle(raw.slice(0, 64));
    if (!check.ok) return json({ handle: check.handle, available: false, reason: check.reason });
    const [taken] = await db().select().from(schema.usernames).where(eq(schema.usernames.handle, check.handle)).limit(1);
    if (taken) return json({ handle: check.handle, available: false, reason: "That username is taken", owner: taken.address });
    const [hold] = await db().select().from(schema.usernameReleases).where(eq(schema.usernameReleases.handle, check.handle)).limit(1);
    if (hold && hold.holdUntil > new Date()) return json({ handle: check.handle, available: false, reason: "Recently released; on hold" });
    return json({ handle: check.handle, available: true });
  }

  if (method === "GET" && route === "usernames/lookup") {
    await rateLimit(request, "public.read");
    const list = (new URL(request.url).searchParams.get("addresses") ?? "").split(",").filter(Boolean).slice(0, 50);
    return json({ handles: await handlesFor(list) });
  }

  if (method === "GET" && route === "usernames/claim-message") {
    // One-time, domain-bound claim challenge (EIP-4361 layout): the nonce is stored and consumed by the first claim.
    await rateLimit(request, "auth.challenge");
    const params = new URL(request.url).searchParams;
    const check = validateHandle(params.get("handle") ?? "");
    if (!check.ok) throw new HttpError(check.reason, 400, "invalid_handle");
    const address = params.get("address") ?? "";
    if (!isAddress(address)) throw new HttpError("Invalid address");
    const { domain, uri } = appOrigin();
    const nonce = randomBytes(16).toString("hex");
    const issued = new Date();
    const expires = new Date(issued.getTime() + 10 * 60 * 1000);
    const message = handleClaimMessage({ domain, uri, handle: check.handle, address: getAddress(address), chainId: chainId(), nonce, issuedAt: issued.toISOString(), expirationTime: expires.toISOString() });
    await db().insert(schema.usernameClaimNonces).values({ nonce, address: getAddress(address), handle: check.handle, domain, chainId: chainId(), message, expiresAt: expires });
    return json({ message, nonce, expiresAt: expires.toISOString() });
  }

  if (method === "POST" && route === "usernames/claim") {
    await rateLimit(request, "auth.verify");
    const body = await readJson(request);
    // Proof of ownership: an EIP-191 signature over a server-issued, single-use, domain-bound claim message, or the
    // signed-in session's wallet (itself proven by a single-use SIWE challenge).
    if (typeof body.signature === "string" && typeof body.message === "string") {
      const fields = parseHandleClaimMessage(body.message);
      if (!fields) throw new HttpError("Claim message is malformed or outdated; request a new one", 400, "malformed");
      const valid = claimMessageValid(fields, Date.now(), { chainId: chainId(), ...appOrigin() });
      if (!valid.ok) throw new HttpError(valid.reason, 401, "stale");
      const [issued] = await db().select().from(schema.usernameClaimNonces).where(eq(schema.usernameClaimNonces.nonce, fields.nonce)).limit(1);
      if (!issued || issued.message !== body.message) throw new HttpError("This claim was not issued by SETTLARK; request a new one", 401, "nonce");
      if (issued.consumedAt) throw new HttpError("This signed claim was already used; sign a new one", 401, "replay");
      if (issued.expiresAt.getTime() <= Date.now()) throw new HttpError("Claim message expired; sign again", 401, "stale");
      const signed = await verifyMessage({ address: fields.address, message: body.message, signature: body.signature as Hex }).catch(() => false);
      if (!signed) throw new HttpError("Signature does not match the wallet", 401, "signature");
      // Atomic single use: only the request that flips consumed_at from NULL proceeds (concurrent replays lose).
      const consumed = await db()
        .update(schema.usernameClaimNonces)
        .set({ consumedAt: new Date() })
        .where(and(eq(schema.usernameClaimNonces.nonce, fields.nonce), isNull(schema.usernameClaimNonces.consumedAt), gt(schema.usernameClaimNonces.expiresAt, new Date())))
        .returning({ nonce: schema.usernameClaimNonces.nonce });
      if (consumed.length !== 1) throw new HttpError("This signed claim was already used; sign a new one", 401, "replay");
      const session = await readSession(request);
      return json(await claimHandle(fields.address, fields.handle, session?.userId ?? null, "signature"));
    }
    const session = await requireCsrf(request);
    const address = await sessionWallet(session.userId);
    return json(await claimHandle(address, textField(body, "handle", 64), session.userId, "session"));
  }

  // ---- Profile & defaults -------------------------------------------------------------------------------------------
  if (method === "GET" && route === "me/profile") {
    const session = await requireUser(request);
    return json(await profileOf(await sessionWallet(session.userId)));
  }

  if (method === "PUT" && route === "me/prefs") {
    const session = await requireCsrf(request);
    const address = await sessionWallet(session.userId);
    const body = await readJson(request);
    const tokens = Array.isArray(body.acceptedTokens) ? body.acceptedTokens.filter((t): t is string => typeof t === "string") : ["tUSD8"];
    if (tokens.length === 0 || tokens.some((t) => !(SUPPORTED_TOKENS as readonly string[]).includes(t))) throw new HttpError("Only tUSD8 is supported on Aevum testnet");
    const values = {
      address,
      acceptedTokens: tokens,
      defaultNote: optionalText(body, "defaultNote", 500),
      senderName: optionalText(body, "senderName", 120),
      senderDetails: optionalText(body, "senderDetails", 500),
      updatedAt: new Date(),
    };
    await db().insert(schema.accountPrefs).values(values).onConflictDoUpdate({ target: schema.accountPrefs.address, set: values });
    return json(await profileOf(address));
  }

  // ---- Contacts -----------------------------------------------------------------------------------------------------
  if (method === "GET" && route === "contacts") {
    const session = await requireUser(request);
    const owner = await sessionWallet(session.userId);
    const saved = await db().select().from(schema.contacts).where(eq(schema.contacts.ownerAddress, owner)).orderBy(desc(schema.contacts.createdAt));
    const sent = await db()
      .select({ payer: schema.invoices.payerAddress, at: schema.invoices.createdAt })
      .from(schema.invoices)
      .where(eq(schema.invoices.creatorAddress, owner))
      .orderBy(desc(schema.invoices.createdAt))
      .limit(50);
    const seen = new Set(saved.map((c) => c.address));
    const recent: { address: string; lastAt: Date }[] = [];
    for (const row of sent) {
      if (!row.payer || seen.has(row.payer)) continue;
      seen.add(row.payer);
      recent.push({ address: row.payer, lastAt: row.at });
      if (recent.length >= 8) break;
    }
    const handles = await handlesFor([...saved.map((c) => c.address), ...recent.map((r) => r.address)]);
    return json({
      contacts: saved.map((c) => ({ id: c.id, address: c.address, label: c.label, handle: handles[c.address] ?? null, createdAt: c.createdAt })),
      recent: recent.map((r) => ({ ...r, handle: handles[r.address] ?? null })),
    });
  }

  if (method === "POST" && route === "contacts") {
    const session = await requireCsrf(request);
    const owner = await sessionWallet(session.userId);
    const body = await readJson(request);
    const target = await resolveRecipient(textField(body, "recipient", 64));
    if (target.kind === "unknown_username") throw new HttpError(`@${target.handle} is not claimed yet`, 404, "unknown_username");
    if (target.kind !== "address" && target.kind !== "username") throw new HttpError(target.kind === "invalid" ? target.reason : "Enter a username or address");
    if (target.address === owner) throw new HttpError("That is your own wallet");
    const label = optionalText(body, "label", 60) ?? "";
    const [row] = await db()
      .insert(schema.contacts)
      .values({ ownerAddress: owner, address: target.address, label })
      .onConflictDoUpdate({ target: [schema.contacts.ownerAddress, schema.contacts.address], set: { label } })
      .returning();
    return json({ contact: { id: row!.id, address: row!.address, label: row!.label, handle: target.handle } });
  }

  if (method === "DELETE" && path[0] === "contacts" && path[1] && path.length === 2) {
    const session = await requireCsrf(request);
    const owner = await sessionWallet(session.userId);
    const removed = await db().delete(schema.contacts).where(and(eq(schema.contacts.id, path[1]), eq(schema.contacts.ownerAddress, owner))).returning();
    if (removed.length === 0) throw new HttpError("Contact not found", 404, "not_found");
    return json({ ok: true });
  }

  // ---- Invoices -----------------------------------------------------------------------------------------------------
  if (method === "POST" && route === "invoices/send") {
    const session = await requireCsrf(request);
    const creator = await sessionWallet(session.userId);
    const body = await readJson(request);
    const toRaw = typeof body.to === "string" ? body.to : "";
    const target = await resolveRecipient(toRaw);
    let payer: Address | null = null;
    if (target.kind === "address" || target.kind === "username") payer = target.address;
    else if (target.kind === "unknown_username") throw new HttpError(`@${target.handle} has not been claimed by any wallet`, 404, "unknown_username");
    else if (target.kind === "invalid") throw new HttpError(target.reason, 400, "invalid_recipient");
    else if (body.openLink !== true) throw new HttpError("Add who this invoice is for");
    if (payer === creator) throw new HttpError("You cannot bill your own wallet");

    if (!Array.isArray(body.lines) || body.lines.length === 0) throw new HttpError("Add at least one item");
    if (body.lines.length > 50) throw new HttpError("Too many items");
    const lines = body.lines.map((raw, index) => {
      const row = raw as Record<string, unknown>;
      const description = typeof row.description === "string" && row.description.trim() ? row.description.trim().slice(0, 180) : `Item ${index + 1}`;
      const quantity = BigInt(String(row.quantity ?? "1").trim() || "1");
      if (quantity <= 0n || quantity > 1_000_000n) throw new HttpError("Quantity must be between 1 and 1,000,000");
      const unitPrice = money(row.amount ?? row.unitPrice, "Amount");
      return { description, quantity, unitPrice };
    });
    const discount = body.discount ? money(body.discount, "Discount") : 0n;
    const taxPercent = body.taxPercent ? String(body.taxPercent) : "0";
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(taxPercent)) throw new HttpError("Tax must be a percentage like 7.5");
    const taxBps = BigInt(Math.round(Number(taxPercent) * 100));
    let totals;
    try {
      totals = invoiceTotals(lines, { discount, taxBps });
    } catch (error) {
      throw new HttpError(error instanceof Error ? error.message : "Invalid totals");
    }
    if (totals.total <= 0n) throw new HttpError("Total must be more than zero");

    const due = typeof body.dueAt === "string" && body.dueAt ? new Date(body.dueAt) : defaultDueDate(new Date());
    if (Number.isNaN(due.getTime())) throw new HttpError("Invalid due date");
    if (due.getTime() < Date.now() - 24 * 60 * 60 * 1000) throw new HttpError("Due date is in the past");

    const prefs = await profileOf(creator);
    const tokens = Array.isArray(body.acceptedTokens) ? body.acceptedTokens.filter((t): t is string => typeof t === "string") : prefs.prefs.acceptedTokens;
    if (tokens.length === 0 || tokens.some((t) => !(SUPPORTED_TOKENS as readonly string[]).includes(t))) throw new HttpError("Only tUSD8 is supported on Aevum testnet");
    const note = optionalText(body, "note", 1000) ?? "";
    const senderName = optionalText(body, "senderName", 120);
    const senderDetails = optionalText(body, "senderDetails", 500);

    // Idempotency: one invoice per (creator wallet, client key). A retried request returns the first result.
    const idempotencyKey = typeof body.idempotencyKey === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(body.idempotencyKey) ? body.idempotencyKey : null;
    if (!idempotencyKey) throw new HttpError("idempotencyKey is required (8-80 chars of A-Z a-z 0-9 _ -)", 400, "idempotency");
    const [existing] = await db().select().from(schema.invoices).where(and(eq(schema.invoices.creatorAddress, creator), eq(schema.invoices.idempotencyKey, idempotencyKey))).limit(1);
    if (existing) {
      const [v] = await views([existing]);
      return json({ invoice: v, replayed: true, totals: Object.fromEntries(Object.entries(totals).map(([k, x]) => [k, x.toString()])) });
    }
    // Recipient-specific invoices are bound to the payer wallet ON CHAIN (Checkout.create expectedPayer) and keep their
    // details private by default; open pay links are payable by anyone and are deliberately shareable.
    const restricted = payer !== null && body.openLink !== true;
    const detailsPublic = restricted ? body.detailsPublic === true : true;

    const contract = requireContract("checkout");
    const orgId = await workspaceFor(request, session, creator);
    const number = `SL-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${randomToken(3).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    let created: InvoiceRow;
    try {
      created = await db().transaction(async (tx) => {
        const [draft] = await tx.insert(schema.invoices).values({
          orgId,
          number,
          // 128-bit random, URL-safe: the public link cannot be guessed or enumerated.
          publicToken: randomToken(16),
          amount: totals.total.toString(),
          subtotal: totals.subtotal.toString(),
          discount: totals.discount.toString(),
          taxBps: Number(taxBps),
          recipient: creator,
          creatorAddress: creator,
          payerAddress: payer,
          expectedPayer: restricted ? payer : null,
          detailsPublic,
          idempotencyKey,
          chainId: contract.chainId,
          memo: note,
          dueAt: due,
          acceptedTokens: tokens,
          senderName,
          senderDetails,
          status: "draft",
        }).returning();
        await tx.insert(schema.invoiceLines).values(lines.map((l) => ({ invoiceId: draft!.id, description: l.description, quantity: l.quantity.toString(), unitPrice: l.unitPrice.toString() })));
        const reference = `${draft!.id}:v${draft!.version}`;
        const paymentRef = refOf("invoice", reference);
        const paymentId = paymentIdOf(contract.chainId, contract.address, creator, paymentRef);
        const termsHash = termsHashOf("invoice", {
          chainId: contract.chainId,
          contract: contract.address,
          merchant: creator,
          amount: totals.total,
          reference,
          detailsHash: sha256Hex(canonicalJson({
            memo: note,
            number,
            payer,
            dueAt: due.toISOString(),
            discount: totals.discount.toString(),
            taxBps: taxBps.toString(),
            lines: lines.map((l) => ({ d: l.description, q: l.quantity.toString(), u: l.unitPrice.toString() })).sort((a, b) => (a.d < b.d ? -1 : 1)),
          })),
        });
        // Still a DRAFT: it becomes "issued" (visible to the payer) only after the creator's wallet publishes these
        // exact terms and SETTLARK reads them back from the Checkout contract.
        const [withTerms] = await tx.update(schema.invoices).set({ paymentId, paymentRef, termsHash }).where(eq(schema.invoices.id, draft!.id)).returning();
        return withTerms!;
      });
    } catch (error) {
      // A concurrent retry with the same key lost the unique-index race: return the winner.
      const [winner] = await db().select().from(schema.invoices).where(and(eq(schema.invoices.creatorAddress, creator), eq(schema.invoices.idempotencyKey, idempotencyKey))).limit(1);
      if (!winner) throw error;
      created = winner;
    }
    if (payer && body.saveContact === true) {
      await db().insert(schema.contacts).values({ ownerAddress: creator, address: payer, label: "" }).onConflictDoNothing();
    }
    const [v] = await views([created]);
    return json({ invoice: v, totals: Object.fromEntries(Object.entries(totals).map(([k, x]) => [k, x.toString()])) });
  }

  // ---- Lifecycle: publish, cancel, sync (all verified against the Checkout contract) ----------------------------------
  if (method === "POST" && path[0] === "invoices" && path[1] && path[2] === "publishing" && path.length === 3) {
    const session = await requireCsrf(request);
    const me = await sessionWallet(session.userId);
    const row = await ownInvoice(path[1], me, "creator");
    const next = await markPublishing(row, txHashField(await readJson(request)));
    const [v] = await views([next]);
    return json({ invoice: v });
  }

  if (method === "POST" && path[0] === "invoices" && path[1] && path[2] === "cancelling" && path.length === 3) {
    const session = await requireCsrf(request);
    const me = await sessionWallet(session.userId);
    const row = await ownInvoice(path[1], me, "creator");
    const next = await markCancelling(row, txHashField(await readJson(request)));
    const [v] = await views([next]);
    return json({ invoice: v });
  }

  if (method === "POST" && path[0] === "invoices" && path[1] && path[2] === "sync" && path.length === 3) {
    await rateLimit(request, "public.read");
    const session = await requireCsrf(request);
    const me = await sessionWallet(session.userId);
    const row = await ownInvoice(path[1], me, "party");
    const result = await syncInvoice(row, publishExpiryOf(row.dueAt));
    const [v] = await views([result.invoice]);
    return json({ invoice: v, changed: result.changed, note: result.note ?? null, onchain: result.onchain ? onchainView(result.onchain) : null });
  }

  if (method === "GET" && (route === "invoices/sent" || route === "invoices/received")) {
    const session = await requireUser(request);
    const me = await sessionWallet(session.userId);
    // Sent: everything I created, including drafts still awaiting my signature. Received: only invoices that reached
    // the chain, so a draft the sender never published never shows up as a bill.
    const where = route === "invoices/sent" ? eq(schema.invoices.creatorAddress, me) : and(eq(schema.invoices.payerAddress, me), visibleToPayer);
    const rows = await db().select().from(schema.invoices).where(where).orderBy(desc(schema.invoices.createdAt)).limit(200);
    return json({ invoices: await views(rows), me });
  }

  if (method === "GET" && route === "activity") {
    const session = await requireUser(request);
    const me = await sessionWallet(session.userId);
    const rows = await db()
      .select()
      .from(schema.invoices)
      .where(or(eq(schema.invoices.creatorAddress, me), and(eq(schema.invoices.payerAddress, me), visibleToPayer), eq(schema.invoices.paidByAddress, me)))
      .orderBy(desc(schema.invoices.createdAt))
      .limit(100);
    const items = (await views(rows)).flatMap((inv) => {
      const direction = inv.from.address === me ? "out" : "in";
      const events: { id: string; kind: string; at: unknown; invoice: typeof inv }[] = [];
      if (direction === "out" || inv.to?.address === me) {
        events.push({ id: `${inv.id}:sent`, kind: direction === "out" ? (inv.status === "draft" || inv.status === "publishing" ? "invoice_draft" : "invoice_sent") : "invoice_received", at: inv.issuedAt ?? inv.createdAt, invoice: inv });
      }
      // Attribution: "payment sent" only for the wallet that actually paid; the merchant sees "payment received".
      if (inv.paidAt && (direction === "out" || inv.paidBy?.address === me)) {
        events.push({ id: `${inv.id}:paid`, kind: direction === "out" ? "payment_received" : "payment_sent", at: inv.paidAt, invoice: inv });
      }
      if (inv.status === "cancelled" && direction === "out") events.push({ id: `${inv.id}:cancelled`, kind: "invoice_cancelled", at: inv.issuedAt ?? inv.createdAt, invoice: inv });
      return events;
    });
    items.sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime());
    return json({ items, me });
  }

  if (method === "GET" && path[0] === "invoices" && path[1] === "detail" && path[2]) {
    const session = await requireUser(request);
    const me = await sessionWallet(session.userId);
    let row = await ownInvoice(path[2], me, "party");
    // A payer only sees invoices that reached the chain.
    if (row.creatorAddress !== me && !["issued", "cancelling", "paid"].includes(row.status) && !(row.status === "cancelled" && row.issuedAt)) {
      throw new HttpError("Invoice not found", 404, "not_found");
    }
    // Self-healing: an in-flight publish/cancel/payment is reconciled with the chain on every view.
    if (row.status === "publishing" || row.status === "cancelling" || row.pendingPayTxHash) {
      row = (await syncInvoice(row, publishExpiryOf(row.dueAt)).catch(() => ({ invoice: row }))).invoice;
    }
    const lines = await db().select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, row.id));
    const [v] = await views([row]);
    const viewer = row.creatorAddress === me ? "merchant" : row.paidByAddress === me ? "payer" : "billed";
    // Points the merchant earned from this exact payment, read from the ledger. Null until the worker has written a row.
    const reward = viewer === "merchant" && row.status === "paid" && row.txHash ? await rewardForPayment(session.userId, row.txHash).catch(() => null) : null;
    return json({ invoice: v, lines, me, viewer, reward });
  }

  if (method === "POST" && path[0] === "invoices" && path[1] === "void" && path[2]) {
    // Cancelling is never DB-only for an invoice that exists on chain. A draft that never reached the chain is
    // discarded here; a published invoice must be cancelled by the creator's wallet (Checkout.cancel), then synced.
    const session = await requireCsrf(request);
    const me = await sessionWallet(session.userId);
    let row = await ownInvoice(path[2], me, "creator");
    if (row.status === "draft" || row.status === "publishing" || row.status === "issued") row = (await syncInvoice(row, publishExpiryOf(row.dueAt))).invoice;
    if (row.status === "draft") {
      const next = await cancelDraft(row);
      return json({ status: next.status, onchain: false });
    }
    if (row.status === "issued" || row.status === "cancelling") {
      const { checkout, chainId: cid } = checkoutClient();
      throw new HttpError("This invoice is live on chain. Cancel it with your wallet (Checkout.cancel), then SETTLARK confirms it.", 409, "onchain_cancel_required", {
        paymentId: row.paymentId,
        checkout,
        chainId: cid,
        function: "cancel(bytes32)",
      });
    }
    throw new HttpError(row.status === "paid" ? "A paid invoice cannot be cancelled" : row.status === "publishing" ? "Wait until the invoice finishes publishing" : "Invoice is already cancelled", 409, "state");
  }

  // ---- Fees ---------------------------------------------------------------------------------------------------------
  if (method === "GET" && route === "fees/estimate") {
    await rateLimit(request, "public.read");
    const params = new URL(request.url).searchParams;
    const amount = BigInt(/^\d{1,30}$/.test(params.get("amount") ?? "") ? params.get("amount")! : "0");
    if (amount <= 0n) throw new HttpError("amount (base units) is required");
    const payer = params.get("payer");
    const paymentId = params.get("paymentId");
    const merchant = params.get("merchant");
    const termsHash = params.get("termsHash");
    let gasPriceWei: bigint | null = null;
    let needsApproval = true;
    let simulatedGas: bigint | null = null;
    let source = "unavailable";
    try {
      const client = publicClientFor(chainId(), process.env.RPC_URL);
      gasPriceWei = await client.getGasPrice();
      source = "rpc";
      const checkout = process.env.CHECKOUT_ADDRESS || process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS;
      if (payer && isAddress(payer) && checkout && isAddress(checkout)) {
        const token = (process.env.NEXT_PUBLIC_TUSD8_ADDRESS || TUSD8_ADDRESS) as Address;
        const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [getAddress(payer), getAddress(checkout)] });
        needsApproval = allowance < amount;
        // With the allowance in place, simulate the exact pay() call from the payer under current network conditions.
        if (!needsApproval && paymentId && /^0x[0-9a-fA-F]{64}$/.test(paymentId) && merchant && isAddress(merchant) && termsHash && /^0x[0-9a-fA-F]{64}$/.test(termsHash)) {
          simulatedGas = await client
            .estimateContractGas({ address: getAddress(checkout), abi: checkoutAbi, functionName: "pay", args: [paymentId as Hex, getAddress(merchant), amount, termsHash as Hex], account: getAddress(payer) })
            .catch(() => null);
        }
      }
    } catch {
      gasPriceWei = null;
    }
    const quote = payerFeeQuote({ amount, gasPriceWei: gasPriceWei ?? 0n, needsApproval, simulatedGas });
    return json({
      amount: quote.amount.toString(),
      platformFee: quote.platformFee.toString(),
      tokenTotal: quote.tokenTotal.toString(),
      tokenSymbol: "tUSD8",
      gasUnits: quote.gasUnits.toString(),
      gasPriceWei: gasPriceWei?.toString() ?? null,
      networkFeeWei: gasPriceWei === null ? null : quote.networkFeeWei.toString(),
      nativeSymbol: "tQDAY",
      steps: quote.steps,
      needsApproval,
      source,
      basis: quote.basis,
      guaranteed: false,
      label:
        quote.basis === "simulation"
          ? "Estimated network fee, from a simulation of your payment at the current gas price (+20% headroom). Not a guaranteed maximum: your wallet shows the final fee."
          : "Estimated network fee, from typical gas use at the current gas price (+20% headroom). Not a guaranteed maximum: your wallet shows the final fee.",
    });
  }

  return null;
}

export { DEFAULT_NOTE };

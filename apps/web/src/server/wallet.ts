/**
 * Wallet-first identity and invoicing: usernames per wallet address, contacts, account defaults, and invoices that are
 * sent to an @username or 0x address and settled through the existing Checkout contract.
 */
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { erc20Abi, getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import {
  canonicalJson,
  claimMessageFresh,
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
import { explorerTx, paymentIdOf, publicClientFor, refOf, TUSD8_ADDRESS } from "@settlark/chain";
import { getDb, schema } from "@settlark/db";
import { HttpError, json, optionalText, readJson, textField } from "./http";
import { requireCsrf, requireUser, readSession } from "./session";
import { requireContract, termsHashOf } from "./onchain";
import { rateLimit } from "./rateLimit";
import { randomToken } from "./crypto";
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

async function claimHandle(address: Address, rawHandle: string, userId: string | null) {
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
        .set({ handle, changedAt: new Date(now) })
        .where(and(eq(schema.usernames.address, address), eq(schema.usernames.handle, current.handle)))
        .returning()
        .catch(() => []);
      if (updated.length !== 1) throw new HttpError("That username is taken", 409, "taken");
      return { handle, address, changed: true, previous: current.handle };
    }
    const inserted = await tx
      .insert(schema.usernames)
      .values({ address, handle, userId, claimedAt: new Date(now) })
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
  return {
    id: invoice.id,
    number: invoice.number,
    status: invoice.status,
    displayStatus: invoiceDisplayStatus(invoice.status, invoice.dueAt, Date.now()),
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
    from: { address: payee, handle: handles[payee] ?? null },
    to: payer ? { address: payer, handle: handles[payer] ?? null } : null,
    publicPath: `/invoice/${invoice.publicToken}`,
    paymentId: invoice.paymentId,
    paymentRef: invoice.paymentRef,
    termsHash: invoice.termsHash,
    // On-chain expiry used when the creator publishes the terms: due date + grace, so overdue invoices stay payable.
    publishExpiry: publishExpiryOf(invoice.dueAt),
    acceptedTokens: invoice.acceptedTokens ?? ["tUSD8"],
    senderName: invoice.senderName,
  };
}

async function views(rows: InvoiceRow[]) {
  const handles = await handlesFor(rows.flatMap((r) => [r.recipient, r.payerAddress]));
  return rows.map((r) => view(r, handles));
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
    const params = new URL(request.url).searchParams;
    const check = validateHandle(params.get("handle") ?? "");
    if (!check.ok) throw new HttpError(check.reason, 400, "invalid_handle");
    const address = params.get("address") ?? "";
    if (!isAddress(address)) throw new HttpError("Invalid address");
    return json({ message: handleClaimMessage({ handle: check.handle, address: getAddress(address), chainId: chainId(), issuedAt: new Date().toISOString() }) });
  }

  if (method === "POST" && route === "usernames/claim") {
    await rateLimit(request, "auth.verify");
    const body = await readJson(request);
    // Proof of ownership: an EIP-191 signature over the canonical claim message, or the signed-in session's wallet.
    if (typeof body.signature === "string" && typeof body.message === "string") {
      const fields = parseHandleClaimMessage(body.message);
      if (!fields) throw new HttpError("Claim message is malformed", 400, "malformed");
      const fresh = claimMessageFresh(fields, Date.now(), chainId());
      if (!fresh.ok) throw new HttpError(fresh.reason, 401, "stale");
      const valid = await verifyMessage({ address: fields.address, message: body.message, signature: body.signature as Hex }).catch(() => false);
      if (!valid) throw new HttpError("Signature does not match the wallet", 401, "signature");
      const session = await readSession(request);
      return json(await claimHandle(fields.address, fields.handle, session?.userId ?? null));
    }
    const session = await requireCsrf(request);
    const address = await sessionWallet(session.userId);
    return json(await claimHandle(address, textField(body, "handle", 64), session.userId));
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

    const contract = requireContract("checkout");
    const orgId = await workspaceFor(request, session, creator);
    const number = `SL-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${randomToken(3).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
    const [draft] = await db().insert(schema.invoices).values({
      orgId,
      number,
      publicToken: randomToken(16),
      amount: totals.total.toString(),
      subtotal: totals.subtotal.toString(),
      discount: totals.discount.toString(),
      taxBps: Number(taxBps),
      recipient: creator,
      creatorAddress: creator,
      payerAddress: payer,
      chainId: contract.chainId,
      memo: note,
      dueAt: due,
      acceptedTokens: tokens,
      senderName,
      senderDetails,
      status: "draft",
    }).returning();
    await db().insert(schema.invoiceLines).values(lines.map((l) => ({ invoiceId: draft!.id, description: l.description, quantity: l.quantity.toString(), unitPrice: l.unitPrice.toString() })));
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
    const [issued] = await db().update(schema.invoices).set({ status: "issued", issuedAt: new Date(), paymentId, paymentRef, termsHash }).where(eq(schema.invoices.id, draft!.id)).returning();
    if (payer && body.saveContact === true) {
      await db().insert(schema.contacts).values({ ownerAddress: creator, address: payer, label: "" }).onConflictDoNothing();
    }
    const [v] = await views([issued!]);
    return json({ invoice: v, totals: Object.fromEntries(Object.entries(totals).map(([k, x]) => [k, x.toString()])) });
  }

  if (method === "GET" && (route === "invoices/sent" || route === "invoices/received")) {
    const session = await requireUser(request);
    const me = await sessionWallet(session.userId);
    const column = route === "invoices/sent" ? schema.invoices.creatorAddress : schema.invoices.payerAddress;
    const rows = await db().select().from(schema.invoices).where(and(eq(column, me), or(eq(schema.invoices.status, "issued"), eq(schema.invoices.status, "paid"), eq(schema.invoices.status, "cancelled")))).orderBy(desc(schema.invoices.createdAt)).limit(200);
    return json({ invoices: await views(rows), me });
  }

  if (method === "GET" && route === "activity") {
    const session = await requireUser(request);
    const me = await sessionWallet(session.userId);
    const rows = await db().select().from(schema.invoices).where(or(eq(schema.invoices.creatorAddress, me), eq(schema.invoices.payerAddress, me))).orderBy(desc(schema.invoices.createdAt)).limit(100);
    const items = (await views(rows)).flatMap((inv) => {
      const direction = inv.from.address === me ? "out" : "in";
      const events = [{ id: `${inv.id}:sent`, kind: direction === "out" ? "invoice_sent" : "invoice_received", at: inv.issuedAt ?? inv.createdAt, invoice: inv }];
      if (inv.paidAt) events.push({ id: `${inv.id}:paid`, kind: direction === "out" ? "payment_received" : "payment_sent", at: inv.paidAt, invoice: inv });
      return events;
    });
    items.sort((a, b) => new Date(b.at as Date).getTime() - new Date(a.at as Date).getTime());
    return json({ items, me });
  }

  if (method === "GET" && path[0] === "invoices" && path[1] === "detail" && path[2]) {
    const session = await requireUser(request);
    const me = await sessionWallet(session.userId);
    const [row] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, path[2])).limit(1);
    if (!row || (row.creatorAddress !== me && row.payerAddress !== me)) throw new HttpError("Invoice not found", 404, "not_found");
    const lines = await db().select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, row.id));
    const [v] = await views([row]);
    return json({ invoice: v, lines });
  }

  if (method === "POST" && path[0] === "invoices" && path[1] === "void" && path[2]) {
    const session = await requireCsrf(request);
    const me = await sessionWallet(session.userId);
    const updated = await db().update(schema.invoices).set({ status: "cancelled" }).where(and(eq(schema.invoices.id, path[2]), eq(schema.invoices.creatorAddress, me), eq(schema.invoices.status, "issued"))).returning();
    if (updated.length !== 1) throw new HttpError("Only an unpaid invoice you sent can be cancelled", 409, "state");
    return json({ status: "cancelled" });
  }

  // ---- Fees ---------------------------------------------------------------------------------------------------------
  if (method === "GET" && route === "fees/estimate") {
    await rateLimit(request, "public.read");
    const params = new URL(request.url).searchParams;
    const amount = BigInt(/^\d{1,30}$/.test(params.get("amount") ?? "") ? params.get("amount")! : "0");
    if (amount <= 0n) throw new HttpError("amount (base units) is required");
    const payer = params.get("payer");
    let gasPriceWei: bigint | null = null;
    let needsApproval = true;
    let source = "unavailable";
    try {
      const client = publicClientFor(chainId(), process.env.RPC_URL);
      gasPriceWei = await client.getGasPrice();
      source = "rpc";
      const checkout = process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS;
      if (payer && isAddress(payer) && checkout && isAddress(checkout)) {
        const token = (process.env.NEXT_PUBLIC_TUSD8_ADDRESS || TUSD8_ADDRESS) as Address;
        const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [getAddress(payer), getAddress(checkout)] });
        needsApproval = allowance < amount;
      }
    } catch {
      gasPriceWei = null;
    }
    const quote = payerFeeQuote({ amount, gasPriceWei: gasPriceWei ?? 0n, needsApproval });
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
      label: "Estimate. Network fee is paid in tQDAY and is an upper bound (+20% buffer).",
    });
  }

  return null;
}

export { DEFAULT_NOTE };

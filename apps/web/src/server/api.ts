import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { and, desc, eq, isNull } from "drizzle-orm";
import { decodeEventLog, getAddress, isAddress, keccak256, toBytes, verifyMessage, type Address, type Hex } from "viem";
import {
  assertTransition,
  canonicalJson,
  sha256Hex,
  verifyEvent,
  verifyReceiptContext,
  type Expectation,
  decideAward,
  evaluateAttribution,
  levelFor,
  parsePayrollCsv,
  parseTokenAmount,
  payrollTotal,
  referralCodeFromBytes,
  reviewDecision,
  RULE_VERSION,
  type MissionKey,
  type OrderStatus,
} from "@settlark/core";
import {
  ALLOWED_CHAIN_IDS,
  checkoutAbi,
  escrowAbi,
  explorerTx,
  FINALITY_BLOCKS,
  paymentIdOf,
  refOf,
  publicClientFor,
  TUSD8_ADDRESS,
} from "@settlark/chain";
import { getDb, schema } from "@settlark/db";
import { randomToken, sha256, signValue, safeEqual } from "./crypto";
import { HttpError, json, optionalText, readJson, textField } from "./http";
import { handleRest } from "./rest";
import { handlesFor, handleWallet, identitiesFor, onchainView, publishExpiryOf, sessionWallet } from "./wallet";
import { cancelDraft, checkoutClient, markPaymentSubmitted, syncInvoice } from "./invoice-lifecycle";
import { databaseReady } from "./ready";
import { assertOrigin, clearSession, readSession, requireCsrf, requireUser, writeSession } from "./session";
import { orgFor } from "./authz";
import { rateLimit } from "./rateLimit";
import { requireContract, termsHashOf } from "./onchain";

const GENESIS = "00000000-0000-4000-8000-000000000001";
const SANDBOX_SEASON = "00000000-0000-4000-8000-000000000002";

function db() {
  return getDb();
}

function chainId() {
  return Number(process.env.CHAIN_ID ?? 44005);
}

function sessionSecret() {
  const key = process.env.SESSION_SECRET;
  if (!key || key.length < 32) throw new HttpError("SESSION_SECRET is not configured", 503, "config");
  return key;
}

function addressOf(value: string): Address {
  if (!isAddress(value)) throw new HttpError("Invalid address");
  return getAddress(value);
}


async function notify(userId: string, kind: string, title: string, body: string) {
  await db().insert(schema.notifications).values({ userId, kind, title, body });
}

function siwe(input: { domain: string; address: string; nonce: string; chainId: number; issuedAt: string; expiration: string }) {
  return `${input.domain} wants you to sign in with your Ethereum account:
${input.address}

Sign in to SETTLARK. This request does not move tokens.

URI: ${process.env.APP_ORIGIN ?? "http://localhost:3000"}
Version: 1
Chain ID: ${input.chainId}
Nonce: ${input.nonce}
Issued At: ${input.issuedAt}
Expiration Time: ${input.expiration}`;
}

async function mePayload(userId: string) {
  const database = db();
  const [user] = await database.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const wallets = await database.select().from(schema.wallets).where(eq(schema.wallets.userId, userId));
  const [membership] = await database.select().from(schema.memberships).where(eq(schema.memberships.userId, userId)).limit(1);
  const organization = membership
    ? (await database.select().from(schema.organizations).where(eq(schema.organizations.id, membership.orgId)).limit(1))[0]
    : null;
  const [code] = await database.select().from(schema.referralCodes).where(eq(schema.referralCodes.userId, userId)).limit(1);
  return { user, wallets, organization, membership, referralCode: code?.code ?? null };
}

async function credit(input: {
  userId: string;
  mission: MissionKey;
  eventKey: string;
  seasonId: string;
  weekKey?: string;
  campaignPoints?: bigint;
}) {
  const database = db();
  const prior = await database
    .select()
    .from(schema.pointsLedger)
    .where(and(eq(schema.pointsLedger.userId, input.userId), eq(schema.pointsLedger.seasonId, input.seasonId)));
  const credited = prior.filter((row) => row.status === "credited" || row.status === "pending");
  const decision = decideAward({
    mission: input.mission,
    userId: input.userId,
    eventKey: input.eventKey,
    seasonId: input.seasonId,
    weekKey: input.weekKey,
    campaignPoints: input.campaignPoints,
    alreadyAwardedMissions: credited.map((row) => row.mission as MissionKey),
    awardsForMission: credited.filter((row) => row.mission === input.mission).length,
    eventAlreadyUsedForPayment: credited.some(
      (row) => row.eventKey === input.eventKey && ["first_received_payment", "first_checkout_sale", "first_payout"].includes(row.mission),
    ),
  });
  if (!decision.ok) return decision;
  const risk = reviewDecision({
    sameOwnerPayment: false,
    repeatedCounterpartyCount: 0,
    referralsLastDay: 0,
    accountsFromNetworkLastHour: 0,
    loopDetected: false,
  });
  const status = risk.hold ? "pending" : "credited";
  await database.insert(schema.pointsLedger).values({
    userId: input.userId,
    seasonId: input.seasonId,
    mission: input.mission,
    points: decision.points.toString(),
    idempotencyKey: decision.idempotencyKey,
    eventKey: input.eventKey,
    ruleVersion: decision.ruleVersion,
    status,
    reason: risk.hold ? risk.reasons.join("; ") : "",
  }).onConflictDoNothing();
  return { ...decision, status };
}

export async function handleApi(request: Request, path: string[]): Promise<Response> {
  if (path[0] !== "config") await databaseReady();
  const route = path.join("/");
  const method = request.method.toUpperCase();

  if (method === "GET" && route === "config") {
    return json({
      chainId: chainId(),
      chainName: "QDay Aevum Testnet",
      rpcUrl: process.env.NEXT_PUBLIC_RPC_URL ?? process.env.RPC_URL ?? "https://rpc-test.qday.info",
      explorer: "https://explorer-test.qday.info",
      faucet: "https://faucet.qday.info/",
      token: {
        address: process.env.NEXT_PUBLIC_TUSD8_ADDRESS ?? TUSD8_ADDRESS,
        symbol: "tUSD8",
        decimals: 6,
      },
      nativeSymbol: "tQDAY",
      contracts: {
        checkout: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
        escrow: process.env.NEXT_PUBLIC_ESCROW_ADDRESS || null,
        claim: process.env.NEXT_PUBLIC_CLAIM_ESCROW_ADDRESS || null,
        batch: process.env.NEXT_PUBLIC_BATCH_PAYOUT_ADDRESS || null,
        subscription: process.env.NEXT_PUBLIC_SUBSCRIPTION_ADDRESS || null,
      },
      capabilities: {
        erc4337: "unavailable",
        paymaster: "unavailable",
        x402: "unavailable",
        erc8004: "unavailable",
        settlarkScopedAuthorization: "implemented",
      },
      disclaimer: "Aevum testnet. tUSD8 and tQDAY have no cash value. SLP points are not a token.",
    });
  }

  if (method === "POST" && route === "auth/challenge") {
    await rateLimit(request, "auth.challenge");
    assertOrigin(request);
    const body = await readJson(request);
    const address = addressOf(textField(body, "address", 42));
    const requested = Number(body.chainId ?? chainId());
    const allowed = new Set<number>([chainId(), ...(process.env.SETTLARK_ENV === "development" ? [31337, 440050] : [])]);
    if (!allowed.has(requested) || !ALLOWED_CHAIN_IDS.includes(requested as 44005)) {
      throw new HttpError("Chain is not enabled", 400, "wrong_chain");
    }
    // EIP-4361 requires an alphanumeric nonce (>= 8 chars): 128 bits as hex.
    const nonce = randomBytes(16).toString("hex");
    const issued = new Date();
    const expires = new Date(Date.now() + 10 * 60 * 1000);
    const domain = new URL(process.env.APP_ORIGIN ?? "http://localhost:3000").host;
    const message = siwe({
      domain,
      address,
      nonce,
      chainId: requested,
      issuedAt: issued.toISOString(),
      expiration: expires.toISOString(),
    });
    await db().insert(schema.authChallenges).values({
      address,
      nonce,
      domain,
      chainId: requested,
      message,
      expiresAt: expires,
    });
    return json({ message, expiresAt: expires.toISOString() });
  }

  if (method === "POST" && route === "auth/verify") {
    await rateLimit(request, "auth.verify");
    assertOrigin(request);
    const body = await readJson(request);
    const message = textField(body, "message", 2000);
    const signature = textField(body, "signature", 200) as Hex;
    const nonce = message.match(/Nonce: (.+)/)?.[1];
    if (!nonce) throw new HttpError("Challenge is malformed");
    const [challenge] = await db().select().from(schema.authChallenges).where(eq(schema.authChallenges.nonce, nonce)).limit(1);
    if (!challenge || challenge.consumedAt || challenge.expiresAt < new Date() || challenge.message !== message) {
      throw new HttpError("Challenge expired or already used", 401, "challenge");
    }
    const valid = await verifyMessage({ address: challenge.address as Address, message, signature });
    if (!valid) throw new HttpError("Signature rejected", 401, "signature");
    // Atomic single use: only the request that flips consumed_at from NULL proceeds (concurrent replays lose).
    const consumed = await db()
      .update(schema.authChallenges)
      .set({ consumedAt: new Date() })
      .where(and(eq(schema.authChallenges.id, challenge.id), isNull(schema.authChallenges.consumedAt)))
      .returning({ id: schema.authChallenges.id });
    if (consumed.length !== 1) throw new HttpError("Challenge expired or already used", 401, "challenge");

    // Account + wallet creation is one transaction; the wallet (address, chain) unique index arbitrates races.
    const outcome = await db().transaction(async (tx) => {
      const [existingWallet] = await tx
        .select()
        .from(schema.wallets)
        .where(and(eq(schema.wallets.address, challenge.address), eq(schema.wallets.chainId, challenge.chainId)))
        .limit(1);
      if (existingWallet) return { userId: existingWallet.userId, created: false };
      const [created] = await tx.insert(schema.users).values({ displayName: "New account" }).returning();
      const linked = await tx
        .insert(schema.wallets)
        .values({ userId: created!.id, address: challenge.address, chainId: challenge.chainId, isPrimary: true })
        .onConflictDoNothing()
        .returning({ id: schema.wallets.id });
      if (linked.length !== 1) throw new HttpError("Wallet was linked concurrently; sign in again", 409, "race");
      const code = referralCodeFromBytes(toBytes(keccak256(toBytes(created!.id + challenge.address))));
      await tx.insert(schema.referralCodes).values({ userId: created!.id, code });
      return { userId: created!.id, created: true };
    });
    const userId = outcome.userId;
    if (outcome.created) {
      await attachReferral(userId);
      await credit({ userId, mission: "secure_wallet", eventKey: `wallet:${challenge.address}`, seasonId: GENESIS });
    }
    await writeSession(userId);
    return json(await mePayload(userId));
  }

  if (method === "POST" && route === "auth/signout") {
    await clearSession();
    return json({ ok: true });
  }

  if (method === "GET" && route === "auth/me") {
    const session = await readSession(request);
    if (!session) return json({ user: null });
    return json(await mePayload(session.userId));
  }

  if (method === "POST" && route === "auth/email") {
    await rateLimit(request, "auth.email");
    const session = await requireCsrf(request);
    const body = await readJson(request);
    const email = textField(body, "email", 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError("Invalid email");
    const code = randomToken(6).slice(0, 8);
    await db().insert(schema.devOutbox).values({
      toAddress: email,
      subject: "SETTLARK email verification",
      body: `Local dev mail catcher. Code ${code}. This message was not delivered to an inbox.`,
    });
    await db().update(schema.users).set({ email }).where(eq(schema.users.id, session.userId));
    return json({ delivered: false, channel: "dev_outbox", hint: "Open /dev/outbox. Email delivery is not configured." });
  }

  if (method === "POST" && route === "org") {
    const session = await requireCsrf(request);
    const body = await readJson(request);
    const name = textField(body, "name", 80);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) + "-" + randomToken(4);
    const [org] = await db().insert(schema.organizations).values({ name, slug, ownerId: session.userId }).returning();
    await db().insert(schema.memberships).values({ orgId: org!.id, userId: session.userId, role: "owner" });
    await db().insert(schema.auditLog).values({ orgId: org!.id, actorId: session.userId, action: "org.create", target: org!.id });
    return json({ organization: org });
  }

  if (method === "GET" && route === "invoices") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await db().select().from(schema.invoices).where(eq(schema.invoices.orgId, membership.orgId)).orderBy(desc(schema.invoices.createdAt));
    return json({ invoices: rows });
  }

  if (method === "POST" && route === "invoices") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "commerce.write");
    const body = await readJson(request);
    if (!Array.isArray(body.lines) || body.lines.length === 0) throw new HttpError("Add at least one line");
    let total = 0n;
    const parsed = body.lines.map((line) => {
      const row = line as Record<string, unknown>;
      const description = textField(row, "description", 180);
      const quantity = BigInt(textField(row, "quantity", 12));
      const unitPrice = parseTokenAmount(textField(row, "unitPrice", 40));
      if (quantity <= 0n) throw new HttpError("Quantity must be positive");
      const amount = quantity * unitPrice;
      total += amount;
      return { description, quantity: quantity.toString(), unitPrice: unitPrice.toString() };
    });
    const recipient = addressOf(textField(body, "recipient", 42));
    const [invoice] = await db().insert(schema.invoices).values({
      orgId: membership.orgId,
      number: `INV-${Date.now()}`,
      publicToken: randomToken(24),
      amount: total.toString(),
      recipient,
      chainId: chainId(),
      memo: optionalText(body, "memo") ?? "",
      status: "draft",
    }).returning();
    await db().insert(schema.invoiceLines).values(parsed.map((line) => ({ ...line, invoiceId: invoice!.id })));
    return json({ invoice });
  }

  if (method === "POST" && path[0] === "invoices" && path[2] === "issue") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "commerce.write");
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, path[1]!)).limit(1);
    if (!invoice || invoice.orgId !== membership.orgId) throw new HttpError("Invoice not found", 404, "not_found");
    if (invoice.status !== "draft") throw new HttpError("Only a draft can be issued");
    const contract = requireContract("checkout");
    const lines = await db().select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoice.id));
    const reference = `${invoice.id}:v${invoice.version}`;
    const paymentRef = refOf("invoice", reference);
    const merchant = addressOf(invoice.recipient);
    const paymentId = paymentIdOf(contract.chainId, contract.address, merchant, paymentRef);
    const termsHash = termsHashOf("invoice", {
      chainId: contract.chainId,
      contract: contract.address,
      merchant,
      amount: BigInt(invoice.amount),
      reference,
      detailsHash: sha256Hex(canonicalJson({ memo: invoice.memo, number: invoice.number, lines: lines.map((l) => ({ d: l.description, q: l.quantity, u: l.unitPrice })).sort((a, b) => (a.d < b.d ? -1 : 1)) })),
    });
    // Terms are prepared but the invoice stays a DRAFT: it becomes "issued" only once the merchant wallet publishes
    // them with Checkout.create and SETTLARK reads the same terms back from chain (POST public/invoices/:token/sync).
    await db().update(schema.invoices).set({
      paymentId,
      paymentRef,
      termsHash,
      creatorAddress: merchant,
    }).where(and(eq(schema.invoices.id, invoice.id), eq(schema.invoices.status, "draft")));
    await credit({ userId: session.userId, mission: "first_issued_invoice", eventKey: `invoice:${invoice.id}`, seasonId: GENESIS });
    return json({
      paymentId,
      paymentRef,
      termsHash,
      amount: invoice.amount,
      recipient: invoice.recipient,
      checkout: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
      publicPath: `/invoice/${invoice.publicToken}`,
    });
  }

  if (method === "POST" && path[0] === "invoices" && path[2] === "cancel") {
    // Never DB-only for an invoice that exists on chain: drafts are discarded, published invoices need Checkout.cancel.
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "commerce.write");
    const [found] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, path[1]!)).limit(1);
    if (!found || found.orgId !== membership.orgId) throw new HttpError("Invoice not found", 404, "not_found");
    if (found.status === "paid") throw new HttpError("A paid invoice cannot be cancelled");
    if (found.status === "cancelled") throw new HttpError("Invoice is already cancelled");
    const invoice = found.paymentId ? (await syncInvoice(found, publishExpiryOf(found.dueAt))).invoice : found;
    if (invoice.status === "draft") {
      await cancelDraft(invoice);
      return json({ status: "cancelled", onchain: false });
    }
    const { checkout, chainId: cid } = checkoutClient();
    throw new HttpError("This invoice is live on chain. Cancel it with the merchant wallet (Checkout.cancel), then sync.", 409, "onchain_cancel_required", { paymentId: invoice.paymentId, checkout, chainId: cid, status: invoice.status });
  }

  if (method === "POST" && route === "auth/email/verify") {
    const session = await requireCsrf(request);
    const body = await readJson(request);
    const code = textField(body, "code", 40);
    const [user] = await db().select().from(schema.users).where(eq(schema.users.id, session.userId)).limit(1);
    if (!user?.email) throw new HttpError("Save an email before verifying it");
    const [message] = await db()
      .select()
      .from(schema.devOutbox)
      .where(eq(schema.devOutbox.toAddress, user.email))
      .orderBy(desc(schema.devOutbox.createdAt))
      .limit(1);
    if (!message?.body.includes(`Code ${code}`)) {
      throw new HttpError("That code does not match the latest local mail-catcher message");
    }
    await db().update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, user.id));
    await credit({ userId: user.id, mission: "verified_account", eventKey: `email:${user.email}`, seasonId: GENESIS });
    return json({ verified: true, channel: "dev_outbox", delivered: false });
  }

  if (method === "POST" && path[0] === "public" && path[1] === "invoices" && path[2] && path[3] === "sync" && path.length === 4) {
    // Anyone holding the unguessable link may ask SETTLARK to re-read the chain; it only ever follows chain truth.
    await rateLimit(request, "payments.confirm");
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.publicToken, path[2])).limit(1);
    if (!invoice) throw new HttpError("Invoice not found", 404, "not_found");
    const result = await syncInvoice(invoice, publishExpiryOf(invoice.dueAt));
    return json({ status: result.invoice.status, changed: result.changed, note: result.note ?? null, onchain: result.onchain ? onchainView(result.onchain) : null });
  }

  if (method === "POST" && path[0] === "public" && path[1] === "invoices" && path[2] && path[3] === "payment-submitted" && path.length === 4) {
    await rateLimit(request, "payments.confirm");
    const body = await readJson(request);
    const txHash = textField(body, "txHash", 80) as Hex;
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new HttpError("Invalid transaction hash");
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.publicToken, path[2])).limit(1);
    if (!invoice) throw new HttpError("Invoice not found", 404, "not_found");
    const next = await markPaymentSubmitted(invoice, txHash);
    return json({ status: next.status, pendingPayTxHash: next.pendingPayTxHash });
  }

  if (method === "GET" && path[0] === "public" && path[1] === "invoices" && path[2]) {
    await rateLimit(request, "public.read");
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.publicToken, path[2])).limit(1);
    if (!invoice) throw new HttpError("Invoice not found", 404, "not_found");
    // Privacy: recipient-specific invoices keep items, notes, sender details and the payer's identity private unless
    // the creator chose to share them. Only the creator, the billed wallet or the wallet that paid (signed in) see them.
    const session = await readSession(request);
    const viewer = session ? await sessionWallet(session.userId).catch(() => null) : null;
    const isParty = Boolean(viewer && (viewer === invoice.creatorAddress || viewer === invoice.recipient || viewer === invoice.payerAddress || viewer === invoice.paidByAddress));
    const full = invoice.detailsPublic || isParty;
    const handles = await handlesFor(full ? [invoice.recipient, invoice.payerAddress, invoice.paidByAddress] : [invoice.recipient]);
    const identities = await identitiesFor([invoice.recipient]);
    const common = {
      id: invoice.id,
      number: invoice.number,
      status: invoice.status,
      amount: invoice.amount,
      recipient: invoice.recipient,
      chainId: invoice.chainId,
      paymentId: invoice.paymentId,
      termsHash: invoice.termsHash,
      publishExpiry: publishExpiryOf(invoice.dueAt),
      dueAt: invoice.dueAt,
      txHash: invoice.txHash,
      paidAt: invoice.paidAt,
      pendingPayTxHash: invoice.pendingPayTxHash,
      // On-chain payer binding is public on chain anyway; the UI uses it to stop a wrong wallet before it signs.
      restrictedTo: invoice.expectedPayer,
      acceptedTokens: invoice.acceptedTokens ?? ["tUSD8"],
      explorer: invoice.txHash ? explorerTx(invoice.chainId, invoice.txHash as Hex) : null,
      merchantIdentity: identities[getAddress(invoice.recipient)] ?? "unverified",
    };
    return json({
      invoice: full
        ? {
            ...common,
            memo: invoice.memo,
            paymentRef: invoice.paymentRef,
            creatorAddress: invoice.creatorAddress,
            createdAt: invoice.createdAt,
            payerAddress: invoice.payerAddress,
            paidByAddress: invoice.paidByAddress,
            subtotal: invoice.subtotal ?? invoice.amount,
            discount: invoice.discount,
            taxBps: invoice.taxBps,
            senderName: invoice.senderName,
            senderDetails: invoice.senderDetails,
            redacted: false,
          }
        : {
            ...common,
            memo: "",
            createdAt: invoice.createdAt,
            payerAddress: null,
            paidByAddress: null,
            subtotal: invoice.amount,
            discount: "0",
            taxBps: 0,
            senderName: null,
            senderDetails: null,
            redacted: true,
          },
      viewer: viewer ? { address: viewer, party: isParty } : null,
      handles,
      lines: full ? await db().select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoice.id)) : [],
      checkout: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
      token: process.env.NEXT_PUBLIC_TUSD8_ADDRESS || TUSD8_ADDRESS,
    });
  }

  if (method === "POST" && route === "payments/confirm") {
    await rateLimit(request, "payments.confirm");
    // Canonical confirmation: receipt from the configured RPC only, canonical block, finality, configured contract,
    // decoded event, and every business field matched against the platform record. Rewards are NOT credited here:
    // the worker's single reward pipeline credits them from the same final log.
    const body = await readJson(request);
    const kind = textField(body, "kind", 40);
    const id = textField(body, "id", 80);
    const txHash = textField(body, "txHash", 80) as Hex;
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new HttpError("Invalid transaction hash");
    const contractName = kind === "invoice" || kind === "checkout" ? "checkout" : kind === "escrow_funded" || kind === "escrow_settled" ? "escrow" : null;
    if (!contractName) throw new HttpError("Unsupported confirmation kind");
    const contract = requireContract(contractName);
    const client = publicClientFor(contract.chainId, process.env.RPC_URL);
    const receipt = await client.getTransactionReceipt({ hash: txHash }).catch(() => null);
    if (!receipt) return json({ status: "pending", reason: "receipt not found yet" }, 202);
    const head = await client.getBlockNumber();
    const canonical = await client.getBlock({ blockNumber: receipt.blockNumber }).catch(() => null);
    const confirmations = head >= receipt.blockNumber ? head - receipt.blockNumber : 0n;
    const abi = contractName === "checkout" ? checkoutAbi : escrowAbi;
    const wantedEvent = kind === "invoice" || kind === "checkout" ? "Paid" : kind === "escrow_funded" ? "OrderFunded" : "OrderSettled";
    const decodedLogs = receipt.logs
      .filter((log) => log.address.toLowerCase() === contract.address.toLowerCase())
      .map((log) => {
        try {
          const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics });
          return { eventName: decoded.eventName as string, args: decoded.args as unknown as Record<string, unknown>, logIndex: log.logIndex ?? 0, address: log.address };
        } catch {
          return null;
        }
      })
      .filter((log): log is NonNullable<typeof log> => log !== null && log.eventName === wantedEvent);
    const context = verifyReceiptContext({
      receiptStatus: receipt.status,
      receiptChainId: await client.getChainId(),
      configuredChainId: contract.chainId,
      logAddress: decodedLogs[0]?.address ?? "0x0000000000000000000000000000000000000000",
      configuredContract: contract.address,
      confirmations,
      requiredConfirmations: FINALITY_BLOCKS,
      canonicalBlockHash: canonical?.hash ?? null,
      receiptBlockHash: receipt.blockHash,
    });
    if (context.state === "rejected") throw new HttpError(`Transaction rejected: ${context.reason}`, 422, "mismatch");
    if (context.state === "pending") return json({ status: "confirming", confirmations: confirmations.toString(), required: FINALITY_BLOCKS.toString() }, 202);

    let expectation: Expectation;
    let apply: () => Promise<void>;
    if (kind === "invoice" || kind === "checkout") {
      const record = kind === "invoice"
        ? (await db().select().from(schema.invoices).where(eq(schema.invoices.id, id)).limit(1))[0]
        : (await db().select().from(schema.checkouts).where(eq(schema.checkouts.id, id)).limit(1))[0];
      if (!record?.paymentId || !record.termsHash) throw new HttpError("Record is not payable", 404, "not_found");
      expectation = { event: "Paid", paymentId: record.paymentId as Hex, merchant: record.recipient, amount: BigInt(record.amount), termsHash: record.termsHash as Hex };
      const bound = kind === "invoice" ? (record as typeof schema.invoices.$inferSelect).expectedPayer : null;
      apply = async () => {
        // Attribution: the actual paying wallet comes from the canonical Paid event, stored apart from the billed payer.
        const paid = decodedLogs.find((log) => verifyEvent(log, expectation).ok);
        const actualPayer = paid ? getAddress(String(paid.args.payer)) : null;
        if (bound && actualPayer && actualPayer !== getAddress(bound)) throw new HttpError("Paid by a wallet other than the one this invoice is bound to", 422, "mismatch");
        if (kind === "invoice") await db().update(schema.invoices).set({ status: "paid", paidAt: new Date(), txHash, paidByAddress: actualPayer, pendingPayTxHash: null }).where(eq(schema.invoices.id, id));
        else await db().update(schema.checkouts).set({ status: "paid", txHash }).where(eq(schema.checkouts.id, id));
      };
    } else {
      const [order] = await db().select().from(schema.orders).where(eq(schema.orders.id, id)).limit(1);
      if (!order || order.ledger !== "aevum") throw new HttpError("Aevum order not found", 404, "not_found");
      const terms = (order.plan as { escrow?: { terms?: Record<string, string> } } | null)?.escrow?.terms;
      if (kind === "escrow_funded") {
        if (!terms) throw new HttpError("Order has no planned escrow terms", 409, "state");
        expectation = {
          event: "OrderFunded",
          orderId: order.orderKey as Hex,
          payer: terms.payer!,
          merchant: terms.merchant!,
          agent: terms.agent!,
          grossPrice: BigInt(order.gross),
          maxProviderCost: BigInt(order.maxProviderCost),
          platformFee: BigInt(order.fee),
          minMarginBps: order.minMarginBps,
          expiry: BigInt(terms.expiry!),
          policyVersion: BigInt(terms.policyVersion!),
          workflowHash: terms.workflowHash as Hex,
        };
      } else {
        expectation = { event: "OrderSettled", orderId: order.orderKey as Hex, maxProviderCost: BigInt(order.maxProviderCost), platformFee: BigInt(order.fee) };
        if (!order.outputHash || !order.receiptHash) throw new HttpError("Order has no verified delivery", 409, "state");
      }
      apply = async () => {
        const next: OrderStatus = kind === "escrow_funded" ? "FUNDED" : "SETTLED";
        if (order.status === next) return;
        try {
          assertTransition(order.status as OrderStatus, next, "chain");
        } catch (error) {
          throw new HttpError(error instanceof Error ? error.message : "Invalid order transition", 409, "state");
        }
        await db().update(schema.orders).set({
          status: next,
          txFund: kind === "escrow_funded" ? txHash : order.txFund,
          txSettle: kind === "escrow_settled" ? txHash : order.txSettle,
          updatedAt: new Date(),
        }).where(and(eq(schema.orders.id, order.id), eq(schema.orders.status, order.status)));
        await db().insert(schema.orderEvents).values({ orderId: order.id, status: next, source: "chain", detail: { txHash, blockNumber: receipt.blockNumber.toString() } });
      };
      if (kind === "escrow_settled") {
        const settled = decodedLogs.find((l) => String(l.args.orderId).toLowerCase() === order.orderKey.toLowerCase());
        if (!settled || String(settled.args.outputHash).toLowerCase() !== order.outputHash!.toLowerCase() || String(settled.args.receiptHash).toLowerCase() !== order.receiptHash!.toLowerCase()) {
          throw new HttpError("Settlement does not commit to the verified delivery", 422, "mismatch");
        }
      }
    }
    const matching = decodedLogs.find((log) => verifyEvent(log, expectation).ok);
    if (!matching) {
      const reasons = decodedLogs.map((log) => verifyEvent(log, expectation)).flatMap((r) => (r.ok ? [] : r.mismatches));
      throw new HttpError(`Transaction does not match this record${reasons.length ? `: ${reasons.join("; ")}` : ""}`, 422, "mismatch");
    }
    await apply();
    // Record the canonical log; the worker indexer applies the same log idempotently and runs rewards once.
    await db().insert(schema.chainEvents).values({
      chainId: contract.chainId,
      contract: contract.address.toLowerCase(),
      txHash,
      logIndex: matching.logIndex,
      blockNumber: Number(receipt.blockNumber),
      blockHash: receipt.blockHash,
      eventName: matching.eventName,
      payload: { args: JSON.parse(JSON.stringify(matching.args, (_k, v) => (typeof v === "bigint" ? v.toString() : v))), source: "payments/confirm" },
    }).onConflictDoNothing();
    return json({ status: "confirmed", txHash, explorer: explorerTx(contract.chainId, txHash) });
  }

  if (method === "GET" && route === "workflows") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await db().select().from(schema.workflows).where(eq(schema.workflows.orgId, membership.orgId)).orderBy(desc(schema.workflows.createdAt));
    return json({ workflows: rows });
  }

  if (method === "POST" && route === "workflows") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "workflows.write");
    const body = await readJson(request);
    const [workflow] = await db().insert(schema.workflows).values({
      orgId: membership.orgId,
      name: textField(body, "name", 80),
    }).returning();
    const [version] = await db().insert(schema.workflowVersions).values({
      workflowId: workflow!.id,
      version: 1,
      graph: body.graph ?? { nodes: [], edges: [] },
      price: "2000000",
      maxProviderCost: "1380000",
      feeBps: 100,
      minMarginBps: 3000,
    }).returning();
    return json({ workflow, version });
  }

  if (method === "POST" && path[0] === "workflows" && path[2] === "sandbox") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "workflows.write");
    const [workflow] = await db().select().from(schema.workflows).where(eq(schema.workflows.id, path[1]!)).limit(1);
    if (!workflow || workflow.orgId !== membership.orgId) throw new HttpError("Workflow not found", 404, "not_found");
    const [version] = await db().select().from(schema.workflowVersions).where(eq(schema.workflowVersions.workflowId, workflow.id)).limit(1);
    const body = await readJson(request);
    const series = Array.isArray(body.series) ? body.series.map(Number).filter((n) => Number.isFinite(n)) : [];
    let market: unknown = null;
    let marketError: string | null = null;
    try {
      const response = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR", { signal: AbortSignal.timeout(8000) });
      if (!response.ok) marketError = `Market provider returned ${response.status}`;
      else market = await response.json();
    } catch (error) {
      marketError = error instanceof Error ? error.message : "Market provider unavailable";
    }
    const stats = series.length
      ? {
          count: series.length,
          min: Math.min(...series),
          max: Math.max(...series),
          mean: series.reduce((sum, n) => sum + n, 0) / series.length,
        }
      : null;
    const output = {
      mode: "sandbox",
      label: "Sandbox simulation. No tokens moved and no Aevum points were credited.",
      market,
      marketError,
      stats,
      provider: "settlark-demo",
    };
    const [run] = await db().insert(schema.workflowRuns).values({
      versionId: version?.id,
      mode: "sandbox",
      status: marketError && !stats ? "failed" : "completed",
      output,
    }).returning();
    return json({ run });
  }

  if (method === "GET" && route === "rewards") {
    const session = await requireUser(request);
    const rows = await db().select().from(schema.pointsLedger).where(eq(schema.pointsLedger.userId, session.userId)).orderBy(desc(schema.pointsLedger.createdAt));
    const lifetime = rows.filter((row) => row.status === "credited").reduce((sum, row) => sum + BigInt(row.points), 0n);
    return json({
      ruleVersion: RULE_VERSION,
      disclaimer: "SLP are non-transferable application points. They are not a token, prize, or yield.",
      lifetime: lifetime.toString(),
      level: levelFor(lifetime),
      ledger: rows,
    });
  }

  if (method === "GET" && route === "referrals") {
    const session = await requireUser(request);
    const [code] = await db().select().from(schema.referralCodes).where(eq(schema.referralCodes.userId, session.userId)).limit(1);
    const attributions = code
      ? await db().select({ status: schema.referralAttributions.status, capturedAt: schema.referralAttributions.capturedAt }).from(schema.referralAttributions).where(eq(schema.referralAttributions.codeId, code.id))
      : [];
    return json({
      code: code?.code ?? null,
      url: code ? `${process.env.APP_ORIGIN ?? "http://localhost:3000"}/?ref=${code.code}` : null,
      counts: {
        captured: attributions.filter((row) => row.status === "captured").length,
        verified: attributions.filter((row) => row.status === "verified").length,
      },
      singleLevel: true,
    });
  }

  if (method === "POST" && route === "referrals/attribute") {
    assertOrigin(request);
    const body = await readJson(request);
    const code = textField(body, "code", 20);
    const [found] = await db().select().from(schema.referralCodes).where(eq(schema.referralCodes.code, code)).limit(1);
    if (!found) throw new HttpError("Unknown referral code", 404, "not_found");
    const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
    const payload = `${code}.${exp}`;
    const jar = await cookies();
    jar.set("sl_ref", `${payload}.${signValue(sessionSecret(), payload)}`, {
      httpOnly: true,
      sameSite: "lax",
      secure: (process.env.APP_ORIGIN ?? "").startsWith("https://"),
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
    return json({ ok: true });
  }

  if (method === "GET" && route === "leaderboard") {
    const rows = await db()
      .select({ alias: schema.users.alias, points: schema.pointsLedger.points, status: schema.pointsLedger.status, optIn: schema.users.leaderboardOptIn })
      .from(schema.pointsLedger)
      .innerJoin(schema.users, eq(schema.users.id, schema.pointsLedger.userId))
      .where(eq(schema.pointsLedger.seasonId, GENESIS));
    const totals = new Map<string, bigint>();
    for (const row of rows) {
      if (!row.optIn || !row.alias || row.status !== "credited") continue;
      totals.set(row.alias, (totals.get(row.alias) ?? 0n) + BigInt(row.points));
    }
    const board = [...totals.entries()].sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1)).slice(0, 50);
    return json({ board: board.map(([alias, points]) => ({ alias, points: points.toString() })), disclaimer: "Opt-in aliases only. Testnet points have no cash value." });
  }

  if (method === "GET" && route === "notifications") {
    const session = await requireUser(request);
    const rows = await db().select().from(schema.notifications).where(eq(schema.notifications.userId, session.userId)).orderBy(desc(schema.notifications.createdAt));
    return json({ notifications: rows });
  }

  if (method === "POST" && route === "keys") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "keys.manage");
    const body = await readJson(request);
    const secret = `sl_test_${randomToken(24)}`;
    await db().insert(schema.apiKeys).values({
      orgId: membership.orgId,
      name: textField(body, "name", 60),
      prefix: secret.slice(0, 12),
      hash: sha256(secret),
      scopes: optionalText(body, "scopes") ?? "read",
    });
    return json({ token: secret, warning: "Shown once. Store the hash only." });
  }

  if (method === "GET" && route === "keys") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await db().select({
      id: schema.apiKeys.id,
      name: schema.apiKeys.name,
      prefix: schema.apiKeys.prefix,
      scopes: schema.apiKeys.scopes,
      revokedAt: schema.apiKeys.revokedAt,
      lastUsedAt: schema.apiKeys.lastUsedAt,
    }).from(schema.apiKeys).where(eq(schema.apiKeys.orgId, membership.orgId));
    return json({ keys: rows });
  }

  if (method === "POST" && route === "payroll/preview") {
    await requireCsrf(request);
    const body = await readJson(request);
    const rows = parsePayrollCsv(textField(body, "csv", 20000));
    return json({ rows: rows.map((row) => ({ recipient: row.recipient, amount: row.amount.toString() })), total: payrollTotal(rows).toString(), execution: process.env.PAYROLL_EXECUTION === "true" ? "enabled" : "disabled" });
  }

  if (method === "POST" && route === "partners") {
    const session = await requireCsrf(request);
    const body = await readJson(request);
    const [partner] = await db().insert(schema.partners).values({
      userId: session.userId,
      orgName: textField(body, "orgName", 80),
      termsVersion: "illustrative-2026-12-07",
      status: "pending",
    }).returning();
    return json({ partner, disclaimer: "Testnet commission is illustrative only and is not a cash obligation." });
  }

  if (method === "GET" && route === "intelligence") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const invoiceRows = await db().select().from(schema.invoices).where(eq(schema.invoices.orgId, membership.orgId));
    const paid = invoiceRows.filter((row) => row.status === "paid");
    const revenue = paid.reduce((sum, row) => sum + BigInt(row.amount), 0n);
    return json({
      asOf: new Date().toISOString(),
      ledger: "aevum",
      revenue: revenue.toString(),
      invoiceCount: invoiceRows.length,
      paidCount: paid.length,
      note: "Figures are reconciled records for this workspace. They are not a forecast.",
    });
  }

  if (method === "GET" && route === "dev/outbox") {
    if (process.env.SETTLARK_ENV === "production") throw new HttpError("Not available", 404, "not_found");
    const rows = await db().select().from(schema.devOutbox).orderBy(desc(schema.devOutbox.createdAt)).limit(50);
    return json({ messages: rows, label: "Local dev mail catcher. These messages were not delivered." });
  }

  const wallet = await handleWallet(request, path, method, route);
  if (wallet) return wallet;
  return handleRest(request, path, method, route);
}

async function attachReferral(userId: string) {
  const jar = await cookies();
  const raw = jar.get("sl_ref")?.value;
  if (!raw) return;
  const [code, exp, sig] = raw.split(".");
  if (!code || !exp || !sig) return;
  const payload = `${code}.${exp}`;
  if (!safeEqual(signValue(sessionSecret(), payload), sig) || Number(exp) < Date.now()) return;
  const [found] = await db().select().from(schema.referralCodes).where(eq(schema.referralCodes.code, code)).limit(1);
  if (!found) return;
  const decision = evaluateAttribution({
    inviteeUserId: userId,
    inviterUserId: found.userId,
    inviteeWallets: [],
    inviterWallets: [],
    capturedAt: Number(exp) - 30 * 24 * 60 * 60 * 1000,
    now: Date.now(),
  });
  if (!decision.ok) return;
  await db().insert(schema.referralAttributions).values({ codeId: found.id, inviteeUserId: userId, status: "captured" }).onConflictDoNothing();
  await credit({ userId, mission: "welcome_referred", eventKey: `ref:${found.id}`, seasonId: GENESIS });
}

export { GENESIS, SANDBOX_SEASON, credit, orgFor, notify, addressOf, chainId };

import { cookies } from "next/headers";
import { and, desc, eq } from "drizzle-orm";
import { decodeEventLog, getAddress, isAddress, keccak256, toBytes, verifyMessage, type Address, type Hex } from "viem";
import {
  assertTransition,
  decideAward,
  evaluateAttribution,
  hasRole,
  levelFor,
  parsePayrollCsv,
  parseTokenAmount,
  payrollTotal,
  referralCodeFromBytes,
  reviewDecision,
  RULE_VERSION,
  type MissionKey,
  type OrderStatus,
  type Role,
} from "@settlark/core";
import {
  ALLOWED_CHAIN_IDS,
  checkoutAbi,
  escrowAbi,
  explorerTx,
  publicClientFor,
  TUSD8_ADDRESS,
} from "@settlark/chain";
import { getDb, schema } from "@settlark/db";
import { randomToken, sha256, signValue, safeEqual } from "./crypto";
import { HttpError, json, optionalText, readJson, textField } from "./http";
import { handleRest } from "./rest";
import { databaseReady } from "./ready";
import { assertOrigin, clearSession, readSession, requireCsrf, requireUser, writeSession } from "./session";

const GENESIS = "00000000-0000-4000-8000-000000000001";
const SANDBOX_SEASON = "00000000-0000-4000-8000-000000000002";

function db() {
  return getDb();
}

function chainId() {
  return Number(process.env.CHAIN_ID ?? 44005);
}

function encryptionKey() {
  const key = process.env.ENCRYPTION_KEY;
  if (!key || key.length < 32) throw new HttpError("ENCRYPTION_KEY is not configured", 503, "config");
  return key;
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

async function orgFor(userId: string, role: Role = "viewer") {
  const [membership] = await db()
    .select()
    .from(schema.memberships)
    .where(eq(schema.memberships.userId, userId))
    .limit(1);
  if (!membership) throw new HttpError("Create an organization first", 409, "no_org");
  if (!hasRole(membership.role as Role, role)) throw new HttpError("Insufficient role", 403, "role");
  return membership;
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
    assertOrigin(request);
    const body = await readJson(request);
    const address = addressOf(textField(body, "address", 42));
    const requested = Number(body.chainId ?? chainId());
    const allowed = new Set<number>([chainId(), ...(process.env.SETTLARK_ENV === "development" ? [31337, 440050] : [])]);
    if (!allowed.has(requested) || !ALLOWED_CHAIN_IDS.includes(requested as 44005)) {
      throw new HttpError("Chain is not enabled", 400, "wrong_chain");
    }
    const nonce = randomToken(16);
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
    await db().update(schema.authChallenges).set({ consumedAt: new Date() }).where(eq(schema.authChallenges.id, challenge.id));

    const [existingWallet] = await db()
      .select()
      .from(schema.wallets)
      .where(and(eq(schema.wallets.address, challenge.address), eq(schema.wallets.chainId, challenge.chainId)))
      .limit(1);
    let userId = existingWallet?.userId;
    if (!userId) {
      const [created] = await db().insert(schema.users).values({ displayName: "New account" }).returning();
      userId = created!.id;
      await db().insert(schema.wallets).values({ userId, address: challenge.address, chainId: challenge.chainId, isPrimary: true });
      const code = referralCodeFromBytes(toBytes(keccak256(toBytes(userId + challenge.address))));
      await db().insert(schema.referralCodes).values({ userId, code });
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
    const session = await readSession();
    if (!session) return json({ user: null });
    return json(await mePayload(session.userId));
  }

  if (method === "POST" && route === "auth/email") {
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
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await db().select().from(schema.invoices).where(eq(schema.invoices.orgId, membership.orgId)).orderBy(desc(schema.invoices.createdAt));
    return json({ invoices: rows });
  }

  if (method === "POST" && route === "invoices") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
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
    const membership = await orgFor(session.userId, "finance");
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, path[1]!)).limit(1);
    if (!invoice || invoice.orgId !== membership.orgId) throw new HttpError("Invoice not found", 404, "not_found");
    if (invoice.status !== "draft") throw new HttpError("Only a draft can be issued");
    const paymentId = keccak256(toBytes(`settlark-invoice:${invoice.id}:v${invoice.version}`));
    const termsHash = keccak256(toBytes(`${invoice.amount}:${invoice.recipient}:${paymentId}`));
    await db().update(schema.invoices).set({
      status: "issued",
      issuedAt: new Date(),
      paymentId,
      termsHash,
    }).where(eq(schema.invoices.id, invoice.id));
    await credit({ userId: session.userId, mission: "first_issued_invoice", eventKey: `invoice:${invoice.id}`, seasonId: GENESIS });
    return json({
      paymentId,
      termsHash,
      amount: invoice.amount,
      recipient: invoice.recipient,
      checkout: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
      publicPath: `/invoice/${invoice.publicToken}`,
    });
  }

  if (method === "POST" && path[0] === "invoices" && path[2] === "cancel") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, path[1]!)).limit(1);
    if (!invoice || invoice.orgId !== membership.orgId) throw new HttpError("Invoice not found", 404, "not_found");
    if (invoice.status === "paid") throw new HttpError("A paid invoice cannot be cancelled");
    if (invoice.status === "cancelled") throw new HttpError("Invoice is already cancelled");
    await db().update(schema.invoices).set({ status: "cancelled" }).where(eq(schema.invoices.id, invoice.id));
    return json({ status: "cancelled" });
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

  if (method === "GET" && path[0] === "public" && path[1] === "invoices" && path[2]) {
    const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.publicToken, path[2])).limit(1);
    if (!invoice) throw new HttpError("Invoice not found", 404, "not_found");
    const lines = await db().select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoice.id));
    return json({
      invoice: {
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
        amount: invoice.amount,
        recipient: invoice.recipient,
        chainId: invoice.chainId,
        memo: invoice.memo,
        paymentId: invoice.paymentId,
        dueAt: invoice.dueAt,
        txHash: invoice.txHash,
      },
      lines,
      checkout: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
      token: TUSD8_ADDRESS,
    });
  }

  if (method === "POST" && route === "payments/confirm") {
    const body = await readJson(request);
    const kind = textField(body, "kind", 40);
    const txHash = textField(body, "txHash", 80) as Hex;
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new HttpError("Invalid transaction hash");
    const client = publicClientFor(chainId(), process.env.RPC_URL);
    const receipt = await client.getTransactionReceipt({ hash: txHash });
    if (receipt.status !== "success") throw new HttpError("Transaction reverted");
    const head = await client.getBlockNumber();
    const confirmations = head - receipt.blockNumber;
    if (confirmations < 5n) {
      return json({ status: "confirming", confirmations: confirmations.toString(), required: "5" }, 202);
    }
    if (kind === "invoice") {
      const id = textField(body, "id", 80);
      const [invoice] = await db().select().from(schema.invoices).where(eq(schema.invoices.id, id)).limit(1);
      if (!invoice?.paymentId) throw new HttpError("Invoice is not payable", 404, "not_found");
      const checkout = (process.env.CHECKOUT_ADDRESS || process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS) as Address | undefined;
      if (!checkout) throw new HttpError("Checkout contract is not deployed", 503, "not_deployed");
      const paid = receipt.logs
        .filter((log) => log.address.toLowerCase() === checkout.toLowerCase())
        .map((log) => {
          try {
            return client ? decodePaid(log) : null;
          } catch {
            return null;
          }
        })
        .find((event) => event && event.paymentId === invoice.paymentId);
      if (!paid || paid.amount !== BigInt(invoice.amount) || paid.merchant.toLowerCase() !== invoice.recipient.toLowerCase()) {
        throw new HttpError("Transaction does not pay this invoice", 422, "mismatch");
      }
      await db().insert(schema.chainEvents).values({
        chainId: chainId(),
        contract: checkout,
        txHash,
        logIndex: Number(paid.logIndex),
        blockNumber: Number(receipt.blockNumber),
        blockHash: receipt.blockHash,
        eventName: "Paid",
        payload: { paymentId: paid.paymentId, amount: paid.amount.toString(), merchant: paid.merchant },
      }).onConflictDoNothing();
      await db().update(schema.invoices).set({ status: "paid", paidAt: new Date(), txHash }).where(eq(schema.invoices.id, invoice.id));
      const [owner] = await db().select().from(schema.memberships).where(and(eq(schema.memberships.orgId, invoice.orgId), eq(schema.memberships.role, "owner"))).limit(1);
      if (owner) {
        await credit({ userId: owner.userId, mission: "first_received_payment", eventKey: `${chainId()}:${txHash}:${paid.logIndex}`, seasonId: GENESIS });
        await notify(owner.userId, "payment", "Invoice paid", `Payment ${txHash} is confirmed.`);
      }
      return json({ status: "confirmed", txHash, explorer: explorerTx(chainId(), txHash) });
    }
    if (kind === "checkout") {
      const id = textField(body, "id", 80);
      const [checkoutRow] = await db().select().from(schema.checkouts).where(eq(schema.checkouts.id, id)).limit(1);
      if (!checkoutRow?.paymentId) throw new HttpError("Checkout is not payable", 404, "not_found");
      const checkout = (process.env.CHECKOUT_ADDRESS || process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS) as Address | undefined;
      if (!checkout) throw new HttpError("Checkout contract is not deployed", 503, "not_deployed");
      const paid = receipt.logs
        .filter((log) => log.address.toLowerCase() === checkout.toLowerCase())
        .map((log) => {
          try {
            return decodePaid(log);
          } catch {
            return null;
          }
        })
        .find((event) => event && event.paymentId === checkoutRow.paymentId);
      if (!paid || paid.amount !== BigInt(checkoutRow.amount) || paid.merchant.toLowerCase() !== checkoutRow.recipient.toLowerCase()) {
        throw new HttpError("Transaction does not pay this checkout", 422, "mismatch");
      }
      await db().insert(schema.chainEvents).values({
        chainId: chainId(),
        contract: checkout,
        txHash,
        logIndex: Number(paid.logIndex),
        blockNumber: Number(receipt.blockNumber),
        blockHash: receipt.blockHash,
        eventName: "Paid",
        payload: { paymentId: paid.paymentId, amount: paid.amount.toString(), merchant: paid.merchant },
      }).onConflictDoNothing();
      await db().update(schema.checkouts).set({ status: "paid", txHash }).where(eq(schema.checkouts.id, checkoutRow.id));
      const [owner] = await db().select().from(schema.memberships).where(and(eq(schema.memberships.orgId, checkoutRow.orgId), eq(schema.memberships.role, "owner"))).limit(1);
      if (owner) {
        await credit({ userId: owner.userId, mission: "first_checkout_sale", eventKey: `${chainId()}:${txHash}:${paid.logIndex}`, seasonId: GENESIS });
        await notify(owner.userId, "payment", "Checkout paid", `Payment ${txHash} is confirmed.`);
      }
      return json({ status: "confirmed", txHash, explorer: explorerTx(chainId(), txHash) });
    }
    if (kind === "escrow_funded" || kind === "escrow_settled") {
      const id = textField(body, "id", 80);
      const [order] = await db().select().from(schema.orders).where(eq(schema.orders.id, id)).limit(1);
      if (!order || order.ledger !== "aevum") throw new HttpError("Aevum order not found", 404, "not_found");
      const escrow = (process.env.ESCROW_ADDRESS || process.env.NEXT_PUBLIC_ESCROW_ADDRESS) as Address | undefined;
      if (!escrow) throw new HttpError("Escrow contract is not deployed", 503, "not_deployed");
      const wanted = kind === "escrow_funded" ? "OrderFunded" : "OrderSettled";
      const match = receipt.logs.find((log) => {
        if (log.address.toLowerCase() !== escrow.toLowerCase()) return false;
        try {
          const decoded = decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics });
          const args = decoded.args as { orderId?: Hex };
          return decoded.eventName === wanted && args.orderId === order.orderKey;
        } catch {
          return false;
        }
      });
      if (!match) throw new HttpError("Transaction does not match this order", 422, "mismatch");
      const next: OrderStatus = kind === "escrow_funded" ? "FUNDED" : "SETTLED";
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
      }).where(eq(schema.orders.id, order.id));
      await db().insert(schema.orderEvents).values({ orderId: order.id, status: next, source: "chain", detail: { txHash, blockNumber: receipt.blockNumber.toString() } });
      await db().insert(schema.chainEvents).values({
        chainId: chainId(),
        contract: escrow,
        txHash,
        logIndex: match.logIndex ?? 0,
        blockNumber: Number(receipt.blockNumber),
        blockHash: receipt.blockHash,
        eventName: wanted,
        payload: { orderKey: order.orderKey },
      }).onConflictDoNothing();
      if (next === "SETTLED" && order.agentAddress && receipt.from.toLowerCase() === order.agentAddress.toLowerCase()) {
        const [owner] = await db().select().from(schema.memberships).where(and(eq(schema.memberships.orgId, order.orgId), eq(schema.memberships.role, "owner"))).limit(1);
        if (owner) {
          await credit({
            userId: owner.userId,
            mission: "first_autonomous_workflow",
            eventKey: `${chainId()}:${txHash}:${match.logIndex ?? 0}`,
            seasonId: GENESIS,
          });
        }
      }
      return json({ status: "confirmed", txHash, orderStatus: next, explorer: explorerTx(chainId(), txHash) });
    }
    throw new HttpError("Unsupported confirmation kind");
  }

  if (method === "GET" && route === "workflows") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await db().select().from(schema.workflows).where(eq(schema.workflows.orgId, membership.orgId)).orderBy(desc(schema.workflows.createdAt));
    return json({ workflows: rows });
  }

  if (method === "POST" && route === "workflows") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "admin");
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
    const membership = await orgFor(session.userId);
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
    const session = await requireUser();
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
    const session = await requireUser();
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
    const session = await requireUser();
    const rows = await db().select().from(schema.notifications).where(eq(schema.notifications.userId, session.userId)).orderBy(desc(schema.notifications.createdAt));
    return json({ notifications: rows });
  }

  if (method === "POST" && route === "keys") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "admin");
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
    const session = await requireUser();
    const membership = await orgFor(session.userId);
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
    const session = await requireUser();
    const membership = await orgFor(session.userId);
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

  return handleRest(request, path, method, route);
}

function decodePaid(log: { data: Hex; topics: [] | [Hex, ...Hex[]]; logIndex: number | null }) {
  const decoded = decodeEventLog({ abi: checkoutAbi, data: log.data, topics: log.topics });
  if (decoded.eventName !== "Paid") return null;
  const args = decoded.args as { paymentId: Hex; payer: Address; merchant: Address; amount: bigint };
  return { ...args, logIndex: log.logIndex ?? 0 };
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

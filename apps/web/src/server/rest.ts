import { and, desc, eq, inArray } from "drizzle-orm";
import { getAddress, isAddress, keccak256, toBytes, type Address } from "viem";
import { assertWorkflowGraph, hasRole, illustrativeCommission, parsePayrollCsv, payrollTotal, parseTokenAmount, type Role } from "@settlark/core";
import { hashRecipientCaps } from "@settlark/chain";
import { getDb, schema } from "@settlark/db";
import { encryptSecret, randomToken, sha256 } from "./crypto";
import { HttpError, json, optionalText, readJson, textField } from "./http";
import { requireCsrf, requireUser } from "./session";

function database() {
  return getDb();
}

async function orgFor(userId: string, role: Role = "viewer") {
  const [membership] = await database().select().from(schema.memberships).where(eq(schema.memberships.userId, userId)).limit(1);
  if (!membership) throw new HttpError("Create an organization first", 409, "no_org");
  if (!hasRole(membership.role as Role, role)) throw new HttpError("Insufficient role", 403, "role");
  return membership;
}

function addressOf(value: string): Address {
  if (!isAddress(value)) throw new HttpError("Invalid address");
  return getAddress(value);
}

export async function handleRest(request: Request, path: string[], method: string, route: string): Promise<Response> {
  if (method === "POST" && route === "checkouts") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    const body = await readJson(request);
    const amount = parseTokenAmount(textField(body, "amount", 40));
    const recipient = addressOf(textField(body, "recipient", 42));
    const successUrl = optionalText(body, "successUrl");
    if (successUrl) {
      const url = new URL(successUrl);
      if (url.protocol !== "https:" && url.hostname !== "localhost") throw new HttpError("Success URL must be an approved HTTPS origin");
    }
    const [checkout] = await database().insert(schema.checkouts).values({
      orgId: membership.orgId,
      publicToken: randomToken(24),
      amount: amount.toString(),
      recipient,
      chainId: Number(process.env.CHAIN_ID ?? 44005),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      successUrl,
      paymentId: keccak256(toBytes(randomToken(16))),
      termsHash: keccak256(toBytes(`${amount}:${recipient}`)),
    }).returning();
    return json({ checkout, path: `/pay/${checkout!.publicToken}` });
  }

  if (method === "GET" && path[0] === "public" && path[1] === "checkouts" && path[2]) {
    const [checkout] = await database().select().from(schema.checkouts).where(eq(schema.checkouts.publicToken, path[2])).limit(1);
    if (!checkout) throw new HttpError("Checkout not found", 404, "not_found");
    return json({
      checkout: {
        id: checkout.id,
        amount: checkout.amount,
        recipient: checkout.recipient,
        chainId: checkout.chainId,
        status: checkout.status,
        expiresAt: checkout.expiresAt,
        paymentId: checkout.paymentId,
      },
      contract: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
    });
  }

  if (method === "GET" && route === "providers") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select().from(schema.providers).where(eq(schema.providers.orgId, membership.orgId));
    return json({ providers: rows });
  }

  if (method === "POST" && route === "providers") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    const body = await readJson(request);
    const endpoint = optionalText(body, "endpoint");
    if (endpoint) {
      const inspected = inspectEndpoint(endpoint);
      if (!inspected) throw new HttpError("Provider endpoint is not a public HTTPS URL");
    }
    const [provider] = await database().insert(schema.providers).values({
      orgId: membership.orgId,
      name: textField(body, "name", 80),
      serviceType: textField(body, "serviceType", 64),
      payoutAddress: addressOf(textField(body, "payoutAddress", 42)),
      endpoint,
      outputSchema: textField(body, "outputSchema", 64),
      price: parseTokenAmount(textField(body, "price", 40)).toString(),
      attestation: "merchant",
    }).returning();
    return json({ provider, attestation: "Merchant-approved recipient. This is not an ERC-8004 trust claim." });
  }

  if (method === "POST" && route === "orders") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    const body = await readJson(request);
    const gross = parseTokenAmount(textField(body, "gross", 40));
    const fee = parseTokenAmount(String(body.fee ?? "0.02"));
    const maxProviderCost = parseTokenAmount(String(body.maxProviderCost ?? "1.38"));
    const [order] = await database().insert(schema.orders).values({
      orgId: membership.orgId,
      status: "QUOTED",
      ledger: body.ledger === "sandbox" ? "sandbox" : "aevum",
      gross: gross.toString(),
      maxProviderCost: maxProviderCost.toString(),
      fee: fee.toString(),
      minMarginBps: Number(body.minMarginBps ?? 3000),
      chainId: Number(process.env.CHAIN_ID ?? 44005),
      orderKey: keccak256(toBytes(randomToken(16))),
      payerAddress: optionalText(body, "payer"),
      agentAddress: optionalText(body, "agent"),
    }).returning();
    await database().insert(schema.orderEvents).values({ orderId: order!.id, status: "QUOTED", source: "app", detail: { ledger: order!.ledger } });
    return json({ order, note: order!.ledger === "sandbox" ? "Sandbox order. It cannot be confirmed on Aevum." : "Quote only until a verified fund transaction." });
  }

  if (method === "GET" && route === "orders") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select().from(schema.orders).where(eq(schema.orders.orgId, membership.orgId)).orderBy(desc(schema.orders.createdAt));
    return json({ orders: rows });
  }

  if (method === "GET" && path[0] === "orders" && path[1] && !path[2]) {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const [order] = await database().select().from(schema.orders).where(eq(schema.orders.id, path[1])).limit(1);
    if (!order || order.orgId !== membership.orgId) throw new HttpError("Order not found", 404, "not_found");
    const events = await database().select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, order.id));
    return json({ order, events });
  }

  if (method === "GET" && route === "agent/grants") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select().from(schema.agentGrants).where(eq(schema.agentGrants.orgId, membership.orgId));
    return json({
      grants: rows,
      note: "App pause is not on-chain revocation. A confirmed revoke transaction is required to reject future settlement.",
    });
  }

  if (method === "POST" && route === "agent/grants") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "owner");
    const body = await readJson(request);
    const [grant] = await database().insert(schema.agentGrants).values({
      orgId: membership.orgId,
      userId: session.userId,
      agentAddress: addressOf(textField(body, "agentAddress", 42)),
      chainId: Number(process.env.CHAIN_ID ?? 44005),
      policyVersion: 1,
      maxPerAction: parseTokenAmount(textField(body, "maxPerAction", 40)).toString(),
      aggregateCap: parseTokenAmount(textField(body, "aggregateCap", 40)).toString(),
      expiry: new Date(textField(body, "expiry", 40)),
    }).returning();
    return json({ grant, chainEnforced: false, explanation: "This record is the application grant. The escrow fund transaction binds the agent on-chain." });
  }

  if (method === "POST" && path[0] === "agent" && path[1] === "grants" && path[3] === "revoke") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "owner");
    await database().update(schema.agentGrants).set({ revokedAt: new Date() }).where(and(eq(schema.agentGrants.id, path[2]!), eq(schema.agentGrants.orgId, membership.orgId)));
    return json({ appPaused: true, chainRevoked: false, explanation: "The worker will stop scheduling. Funds already spent stay spent until you revoke the agent on the escrow." });
  }

  if (method === "POST" && route === "rewards/opt-in") {
    const session = await requireCsrf(request);
    const body = await readJson(request);
    await database().update(schema.users).set({
      alias: textField(body, "alias", 24),
      leaderboardOptIn: body.optIn === true,
    }).where(eq(schema.users.id, session.userId));
    return json({ ok: true });
  }

  if (method === "POST" && route === "store") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
    const body = await readJson(request);
    const price = parseTokenAmount(textField(body, "price", 40));
    const recipient = optionalText(body, "recipient");
    const [product] = await database().insert(schema.products).values({
      orgId: membership.orgId,
      name: textField(body, "name", 80),
      description: optionalText(body, "description") ?? "",
      price: price.toString(),
      kind: body.kind === "workflow" ? "workflow" : "fixed",
      slug: textField(body, "slug", 60).toLowerCase().replace(/[^a-z0-9-]/g, ""),
    }).returning();
    let payPath: string | null = null;
    if (recipient) {
      const payee = addressOf(recipient);
      const [checkout] = await database().insert(schema.checkouts).values({
        orgId: membership.orgId,
        productId: product!.id,
        publicToken: randomToken(24),
        amount: price.toString(),
        recipient: payee,
        chainId: Number(process.env.CHAIN_ID ?? 44005),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        paymentId: keccak256(toBytes(randomToken(16))),
        termsHash: keccak256(toBytes(`${price}:${payee}:${product!.id}`)),
      }).returning();
      payPath = `/pay/${checkout!.publicToken}`;
    }
    return json({ product, path: `/s/${product!.slug}`, payPath });
  }

  if (method === "GET" && route === "store") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select().from(schema.products).where(eq(schema.products.orgId, membership.orgId));
    return json({ products: rows });
  }

  if (method === "GET" && path[0] === "public" && path[1] === "store" && path[2]) {
    const rows = await database().select().from(schema.products).where(and(eq(schema.products.slug, path[2]), eq(schema.products.active, true)));
    const ids = rows.map((row) => row.id);
    const linked = ids.length
      ? await database().select().from(schema.checkouts).where(inArray(schema.checkouts.productId, ids))
      : [];
    return json({
      products: rows.map((row) => {
        const checkout = linked.find((item) => item.productId === row.id && item.status === "open");
        return {
          name: row.name,
          description: row.description,
          price: row.price,
          kind: row.kind,
          payPath: checkout ? `/pay/${checkout.publicToken}` : null,
        };
      }),
    });
  }

  if (method === "GET" && path[0] === "public" && path[1] === "claims" && path[2]) {
    const [claim] = await database().select().from(schema.claimLinks).where(eq(schema.claimLinks.id, path[2])).limit(1);
    if (!claim) throw new HttpError("Claim not found", 404, "not_found");
    return json({
      id: claim.id,
      claimKey: claim.claimKey,
      recipient: claim.recipient,
      amount: claim.amount,
      expiry: claim.expiry,
      secretHash: claim.secretHash,
      status: claim.status,
    });
  }

  if (method === "GET" && path[0] === "workflows" && path[1] && !path[2]) {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const [workflow] = await database().select().from(schema.workflows).where(eq(schema.workflows.id, path[1])).limit(1);
    if (!workflow || workflow.orgId !== membership.orgId) throw new HttpError("Workflow not found", 404, "not_found");
    const [version] = await database()
      .select()
      .from(schema.workflowVersions)
      .where(eq(schema.workflowVersions.workflowId, workflow.id))
      .orderBy(desc(schema.workflowVersions.version))
      .limit(1);
    return json({ workflow, version, graph: version?.graph ?? null });
  }

  if (method === "POST" && path[0] === "admin" && path[1] === "reviews" && path[2]) {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "admin");
    const body = await readJson(request);
    const status = textField(body, "status", 40);
    if (!["open", "approved", "rejected"].includes(status)) throw new HttpError("Unknown review status");
    await database().update(schema.riskReviews).set({ status }).where(eq(schema.riskReviews.id, path[2]));
    await database().insert(schema.auditLog).values({
      orgId: membership.orgId,
      actorId: session.userId,
      action: "review.update",
      target: path[2],
      metadata: { status },
    });
    return json({ status });
  }

  if (method === "POST" && route === "claims") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
    const body = await readJson(request);
    const secret = keccak256(toBytes(randomToken(32)));
    const secretHash = keccak256(secret);
    const [claim] = await database().insert(schema.claimLinks).values({
      orgId: membership.orgId,
      claimKey: keccak256(toBytes(randomToken(16))),
      recipient: addressOf(textField(body, "recipient", 42)),
      amount: parseTokenAmount(textField(body, "amount", 40)).toString(),
      expiry: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      secretHash,
      status: "draft",
    }).returning();
    return json({
      claimId: claim!.id,
      claimKey: claim!.claimKey,
      recipient: claim!.recipient,
      amount: claim!.amount,
      expiry: claim!.expiry,
      secret,
      secretHash,
      fragmentPath: `/claim/${claim!.id}#${secret}`,
      bearerClaims: "unavailable",
      explanation: "Recipient-bound only. The secret is a bytes32 returned once. Keep it in the URL fragment. The on-chain hash is keccak256 of those 32 bytes.",
    });
  }

  if (method === "GET" && route === "claims") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select({
      id: schema.claimLinks.id,
      claimKey: schema.claimLinks.claimKey,
      secretHash: schema.claimLinks.secretHash,
      recipient: schema.claimLinks.recipient,
      amount: schema.claimLinks.amount,
      status: schema.claimLinks.status,
      expiry: schema.claimLinks.expiry,
    }).from(schema.claimLinks).where(eq(schema.claimLinks.orgId, membership.orgId));
    return json({ claims: rows });
  }

  if (method === "POST" && route === "payroll") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
    const body = await readJson(request);
    const rows = parsePayrollCsv(textField(body, "csv", 20000));
    const [batch] = await database().insert(schema.payrollBatches).values({
      orgId: membership.orgId,
      total: payrollTotal(rows).toString(),
      rowCount: rows.length,
      status: "draft",
    }).returning();
    await database().insert(schema.payrollRows).values(rows.map((row) => ({
      batchId: batch!.id,
      recipient: row.recipient,
      amount: row.amount.toString(),
    })));
    const batchKey = keccak256(toBytes(batch!.id));
    return json({
      batch: { ...batch, batchKey },
      rows: rows.map((row) => ({ recipient: row.recipient, amount: row.amount.toString() })),
      execution: process.env.PAYROLL_EXECUTION === "true" ? "enabled" : "disabled",
    });
  }

  if (method === "POST" && path[0] === "payroll" && path[2] === "approve") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "owner");
    await database().update(schema.payrollBatches).set({ status: "approved", approvedBy: session.userId }).where(and(eq(schema.payrollBatches.id, path[1]!), eq(schema.payrollBatches.orgId, membership.orgId)));
    return json({ approved: true, executed: false, reason: process.env.PAYROLL_EXECUTION === "true" ? "Queued for the worker." : "Worker execution is off. Approval does not move tokens by itself." });
  }

  if (method === "POST" && route === "subscriptions") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
    const body = await readJson(request);
    const [sub] = await database().insert(schema.subscriptions).values({
      orgId: membership.orgId,
      payer: addressOf(textField(body, "payer", 42)),
      merchant: addressOf(textField(body, "merchant", 42)),
      executor: addressOf(textField(body, "executor", 42)),
      amount: parseTokenAmount(textField(body, "amount", 40)).toString(),
      periodSeconds: Number(body.periodSeconds ?? 86400),
      cap: parseTokenAmount(textField(body, "cap", 40)).toString(),
      expiry: new Date(textField(body, "expiry", 40)),
      subKey: keccak256(toBytes(randomToken(16))),
      chainId: Number(process.env.CHAIN_ID ?? 44005),
    }).returning();
    return json({ subscription: sub, execution: process.env.SUBSCRIPTION_EXECUTION === "true" ? "enabled" : "disabled" });
  }

  if (method === "GET" && route === "subscriptions") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select().from(schema.subscriptions).where(eq(schema.subscriptions.orgId, membership.orgId));
    return json({ subscriptions: rows });
  }

  if (method === "POST" && path[0] === "subscriptions" && path[2] === "cancel") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "finance");
    await database().update(schema.subscriptions).set({ active: false }).where(and(eq(schema.subscriptions.id, path[1]!), eq(schema.subscriptions.orgId, membership.orgId)));
    return json({ cancelled: true, note: "Application cancellation is immediate. Submit the contract cancel() from the payer wallet to revoke the on-chain pull." });
  }

  if (method === "POST" && route === "webhooks") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId, "admin");
    const body = await readJson(request);
    const url = textField(body, "url", 300);
    const secret = randomToken(24);
    const key = process.env.ENCRYPTION_KEY;
    if (!key) throw new HttpError("ENCRYPTION_KEY is not configured", 503, "config");
    const [endpoint] = await database().insert(schema.webhookEndpoints).values({
      orgId: membership.orgId,
      url,
      secretCipher: encryptSecret(key, secret),
      events: optionalText(body, "events") ?? "payment.confirmed",
    }).returning();
    return json({ endpoint: { id: endpoint!.id, url }, secret, warning: "Secret shown once." });
  }

  if (method === "GET" && route === "webhooks") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const rows = await database().select({ id: schema.webhookEndpoints.id, url: schema.webhookEndpoints.url, events: schema.webhookEndpoints.events, active: schema.webhookEndpoints.active }).from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.orgId, membership.orgId));
    return json({ webhooks: rows });
  }

  if (method === "GET" && route === "transactions") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    const invoices = await database().select().from(schema.invoices).where(eq(schema.invoices.orgId, membership.orgId));
    return json({ transactions: invoices.filter((row) => row.txHash).map((row) => ({ id: row.id, kind: "invoice", txHash: row.txHash, amount: row.amount, status: row.status })) });
  }

  if (method === "GET" && route === "admin/reviews") {
    const session = await requireUser();
    const membership = await orgFor(session.userId);
    if (membership.role !== "owner" && membership.role !== "admin") throw new HttpError("Insufficient role", 403, "role");
    const rows = await database().select().from(schema.riskReviews).orderBy(desc(schema.riskReviews.createdAt)).limit(100);
    return json({ reviews: rows });
  }

  if (method === "POST" && path[0] === "workflows" && path[2] === "publish") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    const [version] = await database().select().from(schema.workflowVersions).where(eq(schema.workflowVersions.workflowId, path[1]!)).limit(1);
    const [workflow] = await database().select().from(schema.workflows).where(eq(schema.workflows.id, path[1]!)).limit(1);
    if (!workflow || workflow.orgId !== membership.orgId || !version) throw new HttpError("Workflow not found", 404, "not_found");
    assertWorkflowGraph(version.graph as never);
    await database().update(schema.workflows).set({ status: "published" }).where(eq(schema.workflows.id, workflow.id));
    await database().update(schema.workflowVersions).set({ publishedAt: new Date() }).where(eq(schema.workflowVersions.id, version.id));
    return json({ published: true });
  }

  if (method === "PATCH" && path[0] === "workflows" && path[1] && !path[2]) {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    const [workflow] = await database().select().from(schema.workflows).where(eq(schema.workflows.id, path[1])).limit(1);
    if (!workflow || workflow.orgId !== membership.orgId) throw new HttpError("Workflow not found", 404, "not_found");
    const body = await readJson(request);
    const patch: { graph?: unknown; price?: string; maxProviderCost?: string; feeBps?: number; minMarginBps?: number } = {};
    if (body.graph) {
      assertWorkflowGraph(body.graph as never);
      patch.graph = body.graph;
    }
    if (typeof body.price === "string") patch.price = parseTokenAmount(body.price).toString();
    if (typeof body.maxProviderCost === "string") patch.maxProviderCost = parseTokenAmount(body.maxProviderCost).toString();
    if (typeof body.feeBps === "number") patch.feeBps = body.feeBps;
    if (typeof body.minMarginBps === "number") patch.minMarginBps = body.minMarginBps;
    if (Object.keys(patch).length === 0) throw new HttpError("Nothing to update");
    await database().update(schema.workflowVersions).set(patch).where(eq(schema.workflowVersions.workflowId, workflow.id));
    return json({ ok: true });
  }

  if (method === "POST" && route === "admin/codes") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    if (membership.role !== "owner") throw new HttpError("Insufficient role", 403, "role");
    const body = await readJson(request);
    const code = textField(body, "code", 40);
    await database().insert(schema.redemptionCodes).values({
      seasonId: "00000000-0000-4000-8000-000000000001",
      codeHash: sha256(code),
      points: parseTokenAmount(String(body.points ?? "100")).toString(),
      maxUses: Number(body.maxUses ?? 1),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
    return json({ stored: "hash_only" });
  }

  if (method === "GET" && route === "partners") {
    const session = await requireUser();
    const rows = await database().select().from(schema.partners).where(eq(schema.partners.userId, session.userId));
    return json({ partners: rows, schedule: "Illustrative: 25% / 15% / 10% of eligible fees. Not a cash payout on testnet.", example: illustrativeCommission(20_000n, 0).toString() });
  }

  if (method === "POST" && path[0] === "notifications" && path[2] === "read") {
    const session = await requireCsrf(request);
    await database().update(schema.notifications).set({ readAt: new Date() }).where(and(eq(schema.notifications.id, path[1]!), eq(schema.notifications.userId, session.userId)));
    return json({ ok: true });
  }

  if (method === "POST" && path[0] === "keys" && path[2] === "revoke") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    await database().update(schema.apiKeys).set({ revokedAt: new Date() }).where(and(eq(schema.apiKeys.id, path[1]!), eq(schema.apiKeys.orgId, membership.orgId)));
    return json({ revoked: true });
  }

  if (method === "POST" && path[0] === "orders" && path[2] === "plan") {
    const session = await requireCsrf(request);
    const membership = await orgFor(session.userId);
    const [order] = await database().select().from(schema.orders).where(eq(schema.orders.id, path[1]!)).limit(1);
    if (!order || order.orgId !== membership.orgId) throw new HttpError("Order not found", 404, "not_found");
    const providers = await database().select().from(schema.providers).where(eq(schema.providers.orgId, membership.orgId));
    return json({
      orderId: order.id,
      providers: providers.map((provider) => ({ id: provider.id, serviceType: provider.serviceType, price: provider.price, payout: provider.payoutAddress })),
      capsHashNote: "Recipient caps are bound in the fund transaction.",
      sampleCapsHash: providers.length ? hashRecipientCaps(providers.slice(0, 1).map((provider) => ({ account: addressOf(provider.payoutAddress), cap: BigInt(provider.price) }))) : null,
      blockedReason: providers.length === 0 ? "Register at least one provider before planning." : null,
    });
  }

  throw new HttpError(`No route ${method} /api/v1/${route}`, 404, "not_found");
}

function inspectEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" || (process.env.SETTLARK_ENV === "development" && url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"));
  } catch {
    return false;
  }
}


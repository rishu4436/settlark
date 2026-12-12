import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { getAddress, isAddress, keccak256, toBytes, type Address } from "viem";
import { assertWorkflowGraph, canonicalJson, feeRoundUp, illustrativeCommission, parseAmount, parseBps, parsePayrollCsv, payrollTotal, parseTokenAmount, sha256Hex, workflowContentHash, type WorkflowGraph } from "@settlark/core";
import { claimIdOf, claimSecretHash, hashPayoutRows, hashRecipientCaps, orderIdOf, paymentIdOf, refOf, subIdOf } from "@settlark/chain";
import { collectQuotes, escrowTermsFromPlan, httpTransport, planOrder, toStoredPlan, type RegistryProvider } from "@settlark/agent";
import { decryptSecret } from "./crypto";
import { platformAddress, requireContract, termsHashOf } from "./onchain";
import { getDb, schema } from "@settlark/db";
import { encryptSecret, randomToken, sha256 } from "./crypto";

import { HttpError, isUuid, json, optionalText, readJson, textField } from "./http";
import { requireCsrf, requireUser } from "./session";
import { orgFor, requirePlatform } from "./authz";
import { rateLimit } from "./rateLimit";

function database() {
  return getDb();
}


function addressOf(value: string): Address {
  if (!isAddress(value)) throw new HttpError("Invalid address");
  return getAddress(value);
}

export async function handleRest(request: Request, path: string[], method: string, route: string): Promise<Response> {
  if (method === "POST" && route === "checkouts") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "commerce.write");
    const body = await readJson(request);
    const amount = parseTokenAmount(textField(body, "amount", 40));
    const recipient = addressOf(textField(body, "recipient", 42));
    const successUrl = optionalText(body, "successUrl");
    if (successUrl) {
      const url = new URL(successUrl);
      if (url.protocol !== "https:" && url.hostname !== "localhost") throw new HttpError("Success URL must be an approved HTTPS origin");
    }
    const contract = requireContract("checkout");
    const publicToken = randomToken(24);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const paymentRef = refOf("checkout", publicToken);
    const paymentId = paymentIdOf(contract.chainId, contract.address, recipient, paymentRef);
    const termsHash = termsHashOf("checkout", {
      chainId: contract.chainId,
      contract: contract.address,
      merchant: recipient,
      amount,
      reference: publicToken,
      detailsHash: sha256Hex(canonicalJson({ expiresAt: expiresAt.toISOString(), successUrl })),
    });
    const [checkout] = await database().insert(schema.checkouts).values({
      orgId: membership.orgId,
      publicToken,
      amount: amount.toString(),
      recipient,
      chainId: contract.chainId,
      expiresAt,
      successUrl,
      paymentId,
      paymentRef,
      termsHash,
    }).returning();
    return json({ checkout, paymentRef, path: `/pay/${checkout!.publicToken}`, note: "Register it on chain from the recipient wallet: create(paymentRef, ...) makes msg.sender the merchant." });
  }

  if (method === "GET" && path[0] === "public" && path[1] === "checkouts" && path[2]) {
    await rateLimit(request, "public.read");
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
        paymentRef: checkout.paymentRef,
        termsHash: checkout.termsHash,
      },
      contract: process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS || null,
    });
  }

  if (method === "GET" && route === "providers") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await database().select().from(schema.providers).where(eq(schema.providers.orgId, membership.orgId));
    return json({ providers: rows });
  }

  if (method === "POST" && route === "providers") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "providers.write");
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
    // Per-provider HMAC secret for signed quotes and receipts. Stored encrypted; shown once to configure the provider.
    const key = process.env.ENCRYPTION_KEY;
    if (!key || key.length < 32) throw new HttpError("ENCRYPTION_KEY is not configured", 503, "config");
    const attestationSecret = randomToken(32);
    await database().insert(schema.providerSecrets).values({ providerId: provider!.id, ciphertext: encryptSecret(key, attestationSecret) });
    return json({
      provider,
      attestationSecret,
      providerIdForQuotes: provider!.id,
      attestation: "Merchant-approved recipient with an HMAC operator attestation. Not an ERC-8004 trust claim, not x402.",
    });
  }

  if (method === "POST" && route === "orders") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "orders.write");
    const body = await readJson(request);
    // Economics come only from the published, immutable workflow version, never from the client.
    const workflowId = textField(body, "workflowId", 64);
    const [workflow] = await database().select().from(schema.workflows).where(and(eq(schema.workflows.id, workflowId), eq(schema.workflows.orgId, membership.orgId))).limit(1);
    if (!workflow?.publishedVersionId) throw new HttpError("Publish the workflow before ordering", 409, "unpublished");
    const [version] = await database().select().from(schema.workflowVersions).where(eq(schema.workflowVersions.id, workflow.publishedVersionId)).limit(1);
    if (!version?.publishedAt || !version.contentHash) throw new HttpError("Published version missing", 409, "unpublished");
    const gross = BigInt(version.price);
    const fee = feeRoundUp(gross, BigInt(version.feeBps));
    const [order] = await database().insert(schema.orders).values({
      orgId: membership.orgId,
      workflowVersionId: version.id,
      buyerUserId: session.userId,
      status: "QUOTED",
      ledger: body.ledger === "sandbox" ? "sandbox" : "aevum",
      gross: gross.toString(),
      maxProviderCost: version.maxProviderCost,
      fee: fee.toString(),
      minMarginBps: version.minMarginBps,
      chainId: Number(process.env.CHAIN_ID ?? 44005),
      orderKey: `pending:${randomToken(16)}`,
      policyVersion: version.version,
      workflowHash: version.contentHash,
    }).returning();
    await database().insert(schema.orderEvents).values({ orderId: order!.id, status: "QUOTED", source: "app", detail: { ledger: order!.ledger } });
    return json({ order, note: order!.ledger === "sandbox" ? "Sandbox order. It cannot be confirmed on Aevum." : "Quote only until a verified fund transaction." });
  }

  if (method === "GET" && route === "orders") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await database().select().from(schema.orders).where(eq(schema.orders.orgId, membership.orgId)).orderBy(desc(schema.orders.createdAt));
    return json({ orders: rows });
  }

  if (method === "GET" && path[0] === "orders" && path[1] && !path[2]) {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const [order] = await database().select().from(schema.orders).where(eq(schema.orders.id, path[1])).limit(1);
    if (!order || order.orgId !== membership.orgId) throw new HttpError("Order not found", 404, "not_found");
    const events = await database().select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, order.id));
    return json({ order, events });
  }

  if (method === "GET" && route === "agent/grants") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await database().select().from(schema.agentGrants).where(eq(schema.agentGrants.orgId, membership.orgId));
    return json({
      grants: rows,
      note: "App pause is not on-chain revocation. A confirmed revoke transaction is required to reject future settlement.",
    });
  }

  if (method === "POST" && route === "agent/grants") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "agents.manage");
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
    const membership = await orgFor(request, session.userId, "agents.manage");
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
    const membership = await orgFor(request, session.userId, "commerce.write");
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
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await database().select().from(schema.products).where(and(eq(schema.products.orgId, membership.orgId), eq(schema.products.merchantListing, false)));
    return json({ products: rows });
  }

  if (method === "GET" && path[0] === "public" && path[1] === "store" && path[2]) {
    await rateLimit(request, "public.read");
    const rows = await database().select().from(schema.products).where(and(eq(schema.products.slug, path[2]), eq(schema.products.active, true), eq(schema.products.merchantListing, false)));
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
    await rateLimit(request, "public.read");
    if (!isUuid(path[2])) throw new HttpError("Claim not found", 404, "not_found");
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
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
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
    await requirePlatform(session.userId, "platform.risk");
    const body = await readJson(request);
    const status = textField(body, "status", 40);
    if (!["open", "approved", "rejected"].includes(status)) throw new HttpError("Unknown review status");
    const updated = await database().update(schema.riskReviews).set({ status }).where(eq(schema.riskReviews.id, path[2])).returning({ id: schema.riskReviews.id, orgId: schema.riskReviews.orgId });
    if (updated.length === 0) throw new HttpError("Review not found", 404, "not_found");
    await database().insert(schema.auditLog).values({
      orgId: updated[0]!.orgId,
      actorId: session.userId,
      action: "review.update",
      target: path[2],
      metadata: { status },
    });
    return json({ status });
  }

  if (method === "POST" && route === "claims") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "claims.write");
    const body = await readJson(request);
    const secret = keccak256(toBytes(randomToken(32)));
    const contract = requireContract("claim");
    const funder = addressOf(textField(body, "funder", 42));
    const recipient = addressOf(textField(body, "recipient", 42));
    const claimRef = refOf("claim", randomToken(16));
    const claimKey = claimIdOf(contract.chainId, contract.address, funder, claimRef);
    const secretHash = claimSecretHash(claimKey, recipient, secret);
    const [claim] = await database().insert(schema.claimLinks).values({
      orgId: membership.orgId,
      claimKey,
      claimRef,
      funder,
      recipient,
      amount: parseTokenAmount(textField(body, "amount", 40)).toString(),
      expiry: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      secretHash,
      status: "draft",
    }).returning();
    return json({
      claimId: claim!.id,
      claimKey: claim!.claimKey,
      claimRef,
      funder,
      recipient: claim!.recipient,
      amount: claim!.amount,
      expiry: claim!.expiry,
      secret,
      secretHash,
      fragmentPath: `/claim/${claim!.id}#${secret}`,
      bearerClaims: "unavailable",
      explanation: "Recipient-bound only. The secret is a bytes32 returned once; keep it in the URL fragment. The on-chain hash binds claim id, recipient and secret, and only the funder wallet given here can fund this claim.",
    });
  }

  if (method === "GET" && route === "claims") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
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
    const membership = await orgFor(request, session.userId, "finance.draft");
    const body = await readJson(request);
    const rows = parsePayrollCsv(textField(body, "csv", 20000));
    const payer = body.payer ? addressOf(textField(body, "payer", 42)) : null;
    const [batch] = await database().insert(schema.payrollBatches).values({
      orgId: membership.orgId,
      total: payrollTotal(rows).toString(),
      rowCount: rows.length,
      status: "draft",
      payer,
    }).returning();
    await database().insert(schema.payrollRows).values(rows.map((row) => ({
      batchId: batch!.id,
      recipient: row.recipient,
      amount: row.amount.toString(),
    })));
    const stored = await payrollRowsInOrder(batch!.id);
    const rowsHash = hashPayoutRows(stored);
    const batchKey = refOf("payroll", batch!.id);
    await database().update(schema.payrollBatches).set({ rowsHash, batchKey }).where(eq(schema.payrollBatches.id, batch!.id));
    return json({
      batch: { ...batch, batchKey, rowsHash },
      rows: stored.map((row) => ({ recipient: row.recipient, amount: row.amount.toString() })),
      execution: process.env.PAYROLL_EXECUTION === "true" ? "enabled" : "disabled",
    });
  }

  if (method === "POST" && path[0] === "payroll" && path[2] === "approve") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "finance.approve");
    const body = await readJson(request);
    const [batch] = await database().select().from(schema.payrollBatches).where(and(eq(schema.payrollBatches.id, path[1]!), eq(schema.payrollBatches.orgId, membership.orgId))).limit(1);
    if (!batch) throw new HttpError("Batch not found", 404, "not_found");
    if (batch.status !== "draft") throw new HttpError("Only a draft batch can be approved", 409, "state");
    // The approver confirms the exact rows they reviewed: their rowsHash must equal the stored rows.
    const rows = await payrollRowsInOrder(batch.id);
    const rowsHash = hashPayoutRows(rows);
    if (typeof body.rowsHash !== "string" || body.rowsHash.toLowerCase() !== rowsHash.toLowerCase() || rowsHash !== batch.rowsHash) {
      throw new HttpError("rowsHash does not match the batch rows", 409, "rows_changed");
    }
    const expiry = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await database().update(schema.payrollBatches).set({ status: "approved", approvedBy: session.userId, expiry }).where(and(eq(schema.payrollBatches.id, batch.id), eq(schema.payrollBatches.status, "draft")));
    await database().insert(schema.auditLog).values({ orgId: membership.orgId, actorId: session.userId, action: "payroll.approve", target: batch.id, metadata: { rowsHash, total: batch.total } });
    return json({ approved: true, executed: false, batchKey: batch.batchKey, rowsHash, total: batch.total, expiry: expiry.toISOString(), reason: process.env.PAYROLL_EXECUTION === "true" ? "Queued for the worker." : "Worker execution is off. Approval does not move tokens by itself." });
  }

  if (method === "POST" && route === "subscriptions") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "finance.draft");
    const body = await readJson(request);
    const subsContract = requireContract("subscription");
    const subRef = refOf("subscription", randomToken(16));
    const subscriptionKey = {
      subRef,
      subKey: subIdOf(subsContract.chainId, subsContract.address, addressOf(textField(body, "payer", 42)), subRef),
      chainId: subsContract.chainId,
    };
    const [sub] = await database().insert(schema.subscriptions).values({
      orgId: membership.orgId,
      payer: addressOf(textField(body, "payer", 42)),
      merchant: addressOf(textField(body, "merchant", 42)),
      executor: addressOf(textField(body, "executor", 42)),
      amount: parseTokenAmount(textField(body, "amount", 40)).toString(),
      periodSeconds: Number(body.periodSeconds ?? 86400),
      cap: parseTokenAmount(textField(body, "cap", 40)).toString(),
      expiry: new Date(textField(body, "expiry", 40)),
      subKey: subscriptionKey.subKey,
      subRef: subscriptionKey.subRef,
      chainId: subscriptionKey.chainId,
    }).returning();
    return json({ subscription: sub, execution: process.env.SUBSCRIPTION_EXECUTION === "true" ? "enabled" : "disabled" });
  }

  if (method === "GET" && route === "subscriptions") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await database().select().from(schema.subscriptions).where(eq(schema.subscriptions.orgId, membership.orgId));
    return json({ subscriptions: rows });
  }

  if (method === "POST" && path[0] === "subscriptions" && path[2] === "cancel") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "finance.draft");
    await database().update(schema.subscriptions).set({ active: false }).where(and(eq(schema.subscriptions.id, path[1]!), eq(schema.subscriptions.orgId, membership.orgId)));
    return json({ cancelled: true, note: "Application cancellation is immediate. Submit the contract cancel() from the payer wallet to revoke the on-chain pull." });
  }

  if (method === "POST" && route === "webhooks") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "webhooks.manage");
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
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const rows = await database().select({ id: schema.webhookEndpoints.id, url: schema.webhookEndpoints.url, events: schema.webhookEndpoints.events, active: schema.webhookEndpoints.active }).from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.orgId, membership.orgId));
    return json({ webhooks: rows });
  }

  if (method === "GET" && route === "transactions") {
    const session = await requireUser(request);
    const membership = await orgFor(request, session.userId, "org.read");
    const invoices = await database().select().from(schema.invoices).where(eq(schema.invoices.orgId, membership.orgId));
    return json({ transactions: invoices.filter((row) => row.txHash).map((row) => ({ id: row.id, kind: "invoice", txHash: row.txHash, amount: row.amount, status: row.status })) });
  }

  if (method === "GET" && route === "admin/reviews") {
    const session = await requireUser(request);
    await requirePlatform(session.userId, "platform.risk");
    const rows = await database().select().from(schema.riskReviews).orderBy(desc(schema.riskReviews.createdAt)).limit(100);
    return json({ reviews: rows });
  }

  if (method === "POST" && path[0] === "workflows" && path[2] === "publish") {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "workflows.publish");
    const [workflow] = await database().select().from(schema.workflows).where(eq(schema.workflows.id, path[1]!)).limit(1);
    if (!workflow || workflow.orgId !== membership.orgId) throw new HttpError("Workflow not found", 404, "not_found");
    const [version] = await database().select().from(schema.workflowVersions).where(eq(schema.workflowVersions.workflowId, workflow.id)).orderBy(desc(schema.workflowVersions.version)).limit(1);
    if (!version) throw new HttpError("Workflow has no version", 404, "not_found");
    if (version.publishedAt) return json({ published: true, version: version.version, contentHash: version.contentHash, unchanged: true });
    assertWorkflowGraph(version.graph as never);
    assertEconomics(BigInt(version.price), BigInt(version.maxProviderCost), BigInt(version.feeBps), BigInt(version.minMarginBps));
    const contentHash = versionHash(version);
    await database().update(schema.workflowVersions).set({ publishedAt: new Date(), contentHash }).where(and(eq(schema.workflowVersions.id, version.id), isNull(schema.workflowVersions.publishedAt)));
    await database().update(schema.workflows).set({ status: "published", publishedVersionId: version.id }).where(eq(schema.workflows.id, workflow.id));
    await database().insert(schema.auditLog).values({ orgId: membership.orgId, actorId: session.userId, action: "workflow.publish", target: version.id, metadata: { version: version.version, contentHash } });
    return json({ published: true, version: version.version, contentHash });
  }

  if (method === "PATCH" && path[0] === "workflows" && path[1] && !path[2]) {
    const session = await requireCsrf(request);
    const membership = await orgFor(request, session.userId, "workflows.write");
    const [workflow] = await database().select().from(schema.workflows).where(eq(schema.workflows.id, path[1])).limit(1);
    if (!workflow || workflow.orgId !== membership.orgId) throw new HttpError("Workflow not found", 404, "not_found");
    const body = await readJson(request);
    const [latest] = await database().select().from(schema.workflowVersions).where(eq(schema.workflowVersions.workflowId, workflow.id)).orderBy(desc(schema.workflowVersions.version)).limit(1);
    if (!latest) throw new HttpError("Workflow has no version", 404, "not_found");
    const next = {
      graph: latest.graph as WorkflowGraph,
      price: latest.price,
      maxProviderCost: latest.maxProviderCost,
      feeBps: latest.feeBps,
      minMarginBps: latest.minMarginBps,
    };
    let changed = false;
    if (body.graph !== undefined) {
      assertWorkflowGraph(body.graph as never);
      next.graph = body.graph as WorkflowGraph;
      changed = true;
    }
    if (body.price !== undefined) { next.price = parseAmount(body.price).toString(); changed = true; }
    if (body.maxProviderCost !== undefined) { next.maxProviderCost = parseAmount(body.maxProviderCost, { allowZero: true }).toString(); changed = true; }
    if (body.feeBps !== undefined) { next.feeBps = Number(parseBps(body.feeBps, "feeBps")); changed = true; }
    if (body.minMarginBps !== undefined) { next.minMarginBps = Number(parseBps(body.minMarginBps, "minMarginBps")); changed = true; }
    if (!changed) throw new HttpError("Nothing to update");
    assertEconomics(BigInt(next.price), BigInt(next.maxProviderCost), BigInt(next.feeBps), BigInt(next.minMarginBps));
    if (latest.publishedAt) {
      // Published versions are immutable: edits create the next draft version.
      const [created] = await database().insert(schema.workflowVersions).values({ workflowId: workflow.id, version: latest.version + 1, ...next, graph: next.graph, createdBy: session.userId }).returning();
      return json({ ok: true, version: created!.version, draft: true });
    }
    await database().update(schema.workflowVersions).set({ ...next, graph: next.graph }).where(and(eq(schema.workflowVersions.id, latest.id), isNull(schema.workflowVersions.publishedAt)));
    return json({ ok: true, version: latest.version, draft: true });
  }

  if (method === "POST" && route === "admin/codes") {
    const session = await requireCsrf(request);
    await requirePlatform(session.userId, "platform.codes");
    const body = await readJson(request);
    const code = textField(body, "code", 40);
    await database().insert(schema.redemptionCodes).values({
      seasonId: "00000000-0000-4000-8000-000000000001",
      codeHash: sha256(code),
      // Points are whole numbers, not token amounts.
      points: parseAmount(String(body.points ?? "100"), { mode: "base", max: 100_000n }).toString(),
      maxUses: Number(parseAmount(String(body.maxUses ?? "1"), { mode: "base", max: 10_000n })),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
    return json({ stored: "hash_only" });
  }

  if (method === "GET" && route === "partners") {
    const session = await requireUser(request);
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
    const membership = await orgFor(request, session.userId, "keys.manage");
    await database().update(schema.apiKeys).set({ revokedAt: new Date() }).where(and(eq(schema.apiKeys.id, path[1]!), eq(schema.apiKeys.orgId, membership.orgId)));
    return json({ revoked: true });
  }

  if (method === "POST" && path[0] === "orders" && path[2] === "plan") {
    const session = await requireCsrf(request);
    await rateLimit(request, "orders.plan", session.userId);
    const membership = await orgFor(request, session.userId, "orders.write");
    const body = await readJson(request);
    const [order] = await database().select().from(schema.orders).where(and(eq(schema.orders.id, path[1]!), eq(schema.orders.orgId, membership.orgId))).limit(1);
    if (!order) throw new HttpError("Order not found", 404, "not_found");
    if (order.status !== "QUOTED" || order.txFund) throw new HttpError("Only an unfunded quoted order can be planned", 409, "state");
    if (order.ledger !== "aevum") throw new HttpError("Sandbox orders are simulated and are not planned on chain", 409, "sandbox");
    if (!order.workflowVersionId) throw new HttpError("Order has no workflow version", 409, "unpublished");
    const [version] = await database().select().from(schema.workflowVersions).where(eq(schema.workflowVersions.id, order.workflowVersionId)).limit(1);
    if (!version?.publishedAt || !version.contentHash) throw new HttpError("Workflow version is not published", 409, "unpublished");
    const escrow = requireContract("escrow");
    const agent = platformAddress("WORKER_ADDRESS");
    const feeRecipient = platformAddress("FEE_RECIPIENT_ADDRESS");
    const payer = addressOf(textField(body, "payer", 42));
    const merchant = addressOf(textField(body, "merchant", 42));
    const key = process.env.ENCRYPTION_KEY;
    if (!key || key.length < 32) throw new HttpError("ENCRYPTION_KEY is not configured", 503, "config");
    const providerRows = await database().select().from(schema.providers).where(and(eq(schema.providers.orgId, membership.orgId), eq(schema.providers.active, true)));
    const registry: RegistryProvider[] = [];
    for (const provider of providerRows) {
      if (!provider.endpoint) continue;
      const [secret] = await database().select().from(schema.providerSecrets).where(eq(schema.providerSecrets.providerId, provider.id)).orderBy(desc(schema.providerSecrets.createdAt)).limit(1);
      if (!secret) continue;
      registry.push({
        id: provider.id,
        endpoint: provider.endpoint,
        payoutAddress: provider.payoutAddress,
        secret: decryptSecret(key, secret.ciphertext),
        serviceType: provider.serviceType,
        outputSchema: provider.outputSchema,
        approved: provider.active,
        active: provider.active,
        availabilityBps: provider.availabilityBps,
      });
    }
    if (registry.length === 0) throw new HttpError("Register at least one provider with an endpoint before planning", 409, "no_providers");
    const graph = version.graph as WorkflowGraph;
    const workflowHash = version.contentHash as `0x${string}`;
    const quotes = await collectQuotes({
      graph,
      requestId: order.id,
      workflowHash,
      providers: registry,
      transport: httpTransport({ allowLoopback: process.env.SETTLARK_ENV === "development" }),
      now: Date.now(),
    });
    const plan = planOrder(graph, quotes.candidates, {
      price: BigInt(order.gross),
      maxProviderCost: BigInt(order.maxProviderCost),
      feeBps: BigInt(version.feeBps),
      minMarginBps: BigInt(order.minMarginBps),
      customerMax: BigInt(order.gross),
      now: Date.now(),
    });
    if (!plan.ok) {
      return json({ ok: false, reason: plan.reason, rejected: [...quotes.rejected, ...plan.rejected] });
    }
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 24 * 60 * 60);
    const draft = escrowTermsFromPlan(plan, { payer, merchant, agent, feeRecipient, expiry, policyVersion: BigInt(version.version), workflowHash }, order.minMarginBps);
    const recipientsHash = hashRecipientCaps(draft.caps);
    const stored = toStoredPlan(plan, quotes.signatures, workflowHash, draft, recipientsHash);
    const orderRef = refOf("order", order.id);
    const orderKey = orderIdOf(escrow.chainId, escrow.address, payer, orderRef);
    await database().update(schema.orders).set({
      plan: stored,
      planHash: plan.planHash,
      recipientsHash,
      orderRef,
      orderKey,
      payerAddress: payer,
      agentAddress: agent,
      expiry: new Date(Number(expiry) * 1000),
      updatedAt: new Date(),
    }).where(and(eq(schema.orders.id, order.id), eq(schema.orders.status, "QUOTED")));
    await database().insert(schema.orderEvents).values({ orderId: order.id, status: "QUOTED", source: "app", detail: { planned: plan.planHash } });
    return json({
      ok: true,
      orderId: order.id,
      planHash: plan.planHash,
      economics: plan.economics,
      selections: plan.selections.map((s) => ({ nodeId: s.nodeId, primary: s.primary.providerId, primaryAmount: s.primary.amount, fallback: s.fallback?.providerId ?? null })),
      rejected: [...quotes.rejected, ...plan.rejected],
      fund: {
        escrow: escrow.address,
        orderRef,
        orderKey,
        terms: { ...stored.escrow.terms },
        caps: stored.escrow.caps,
        note: "The payer signs fund(orderRef, terms, caps). The worker acts only after the indexer sees a final OrderFunded log that matches these terms.",
      },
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


async function payrollRowsInOrder(batchId: string) {
  const rows = await database().select().from(schema.payrollRows).where(eq(schema.payrollRows.batchId, batchId)).orderBy(asc(schema.payrollRows.id));
  return rows.map((row) => ({ recipient: getAddress(row.recipient), amount: BigInt(row.amount) }));
}

function assertEconomics(price: bigint, maxProviderCost: bigint, feeBps: bigint, minMarginBps: bigint) {
  if (price <= 0n) throw new HttpError("Price must be positive");
  if (feeBps > 10_000n || minMarginBps > 10_000n) throw new HttpError("Basis points must be at most 10000");
  const fee = feeRoundUp(price, feeBps);
  if (maxProviderCost + fee > price) throw new HttpError("Provider budget plus fee exceeds the price", 422, "infeasible");
  if ((price - maxProviderCost - fee) * 10_000n < price * minMarginBps) throw new HttpError("Provider budget leaves less than the minimum margin", 422, "infeasible");
}

function versionHash(version: { graph: unknown; price: string; maxProviderCost: string; feeBps: number; minMarginBps: number }) {
  return workflowContentHash({ graph: version.graph as WorkflowGraph, price: version.price, maxProviderCost: version.maxProviderCost, feeBps: version.feeBps, minMarginBps: version.minMarginBps });
}

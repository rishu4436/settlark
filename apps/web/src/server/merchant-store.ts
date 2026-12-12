import { and, asc, count, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@settlark/db";
import { MoneyError, parseAmount } from "@settlark/core";
import { type Hex } from "viem";
import { SHOP_SLUG, SHOP_SLUG_MAX, TELEGRAM_USERNAME, type StoreCatalog, type StoreProduct } from "../lib/merchant-store";
import { orgFor } from "./authz";
import { HttpError, isUuid, json, optionalText, readJson, textField } from "./http";
import { checkoutClient, OPEN_PAYER, readOnchainInvoice } from "./invoice-lifecycle";
import { rateLimit } from "./rateLimit";
import { requireCsrf, requireUser } from "./session";

const stores = schema.merchantStores;
const products = schema.products;
const checkouts = schema.checkouts;
const maxProducts = 100;
type Store = typeof stores.$inferSelect;
type Product = typeof products.$inferSelect;

function unavailable(): HttpError {
  return new HttpError("Store or product not found", 404, "not_found");
}

export function telegramUsername(): string | null {
  const name = process.env.TELEGRAM_BOT_USERNAME?.trim();
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  return name && TELEGRAM_USERNAME.test(name) && secret && /^[A-Za-z0-9_-]{32,256}$/.test(secret) ? name : null;
}

const catalogProducts = (orgId: string) => and(eq(products.orgId, orgId), eq(products.merchantListing, true));

async function buildCatalog(store: Store, options: { publicOnly: boolean; telegram?: boolean }): Promise<StoreCatalog> {
  const db = getDb();
  const rows = await db.select().from(products).where(and(
    catalogProducts(store.orgId),
    options.publicOnly ? eq(products.active, true) : undefined,
    options.telegram ? eq(products.kind, "physical") : undefined,
  )).orderBy(desc(products.createdAt), asc(products.id)).limit(maxProducts);

  const ids = rows.map((row) => row.id);
  const ready = ids.length ? await db.selectDistinctOn([checkouts.productId], {
    productId: checkouts.productId,
    token: checkouts.publicToken,
  }).from(checkouts).innerJoin(products, eq(checkouts.productId, products.id)).where(and(
    inArray(checkouts.productId, ids),
    eq(checkouts.orgId, store.orgId),
    eq(checkouts.status, "open"),
    gt(checkouts.merchantAvailableUntil, new Date()),
    eq(checkouts.amount, products.price),
  )).orderBy(checkouts.productId, asc(checkouts.merchantAvailableUntil), asc(checkouts.id)) : [];
  const byProduct = new Map(ready.map(({ productId, token }) => [productId, token]));
  const username = telegramUsername();
  return {
    store: { slug: store.slug, name: store.name, description: store.description, telegramEnabled: store.telegramEnabled },
    products: rows.map((row): StoreProduct => {
      const token = byProduct.get(row.id);
      return { id: row.id, name: row.name, description: row.description, kind: row.kind === "physical" ? "physical" : "digital", price: row.price, active: row.active, payPath: token ? `/pay/${token}` : null };
    }),
    telegramUrl: store.telegramEnabled && username ? `https://t.me/${username}?start=${store.slug}` : null,
  };
}

export async function publicMerchantStore(slug: string, telegram = false): Promise<StoreCatalog | null> {
  if (slug.length > SHOP_SLUG_MAX || !SHOP_SLUG.test(slug)) return null;
  const [store] = await getDb().select().from(stores).where(eq(stores.slug, slug)).limit(1);
  if (!store || (telegram && !store.telegramEnabled)) return null;
  return buildCatalog(store, { publicOnly: true, telegram });
}

function storeDetails(body: Record<string, unknown>) {
  if (typeof body.telegramEnabled !== "boolean") throw new HttpError("Choose whether to publish the shop to Telegram");
  return {
    name: textField(body, "name", 80),
    description: optionalText(body, "description", 400) ?? "",
    telegramEnabled: body.telegramEnabled,
  };
}

function listingDetails(body: Record<string, unknown>) {
  if (body.kind !== "physical" && body.kind !== "digital") throw new HttpError("Choose a product type");
  const priceText = textField(body, "price", 40);
  let price: string;
  try {
    price = parseAmount(priceText).toString();
  } catch (error) {
    if (error instanceof MoneyError) throw new HttpError(error.message);
    throw error;
  }
  return {
    name: textField(body, "name", 80),
    description: optionalText(body, "description", 600) ?? "",
    price,
    kind: body.kind,
  };
}

async function findProduct(orgId: string, id: string): Promise<Product> {
  const [product] = await getDb().select().from(products).where(and(catalogProducts(orgId), eq(products.id, id))).limit(1);
  if (!product) throw unavailable();
  return product;
}

async function attachCheckout(orgId: string, product: Product, body: Record<string, unknown>) {
  const input = textField(body, "checkout", 256);
  const token = input.match(/^\/pay\/([\w-]{32})$/)?.[1];
  if (!token) throw new HttpError("Use the /pay/… path from Studio Checkout");
  const db = getDb();
  const [checkout] = await db.select().from(checkouts).where(and(eq(checkouts.orgId, orgId), eq(checkouts.publicToken, token))).limit(1);
  if (!checkout || (checkout.productId && checkout.productId !== product.id)) throw new HttpError("Checkout is unavailable for this product", 404, "not_found");
  const id = checkout.paymentId;
  if (checkout.amount !== product.price || checkout.status !== "open" || checkout.expiresAt <= new Date() || !id || !/^0x[\da-f]{64}$/i.test(id) || !checkout.paymentRef) {
    throw new HttpError("Use an unexpired checkout for this price and register it from Studio Checkout", 409, "checkout");
  }
  if (checkoutClient().chainId !== checkout.chainId) throw new HttpError("Checkout uses another chain", 409, "checkout");
  const chain = await readOnchainInvoice(id as Hex).catch(() => { throw new HttpError("Could not check the checkout on-chain. Try again.", 503, "rpc"); });
  if (!chain.registered || chain.paid || chain.cancelled || chain.expectedPayer !== OPEN_PAYER ||
    chain.merchant.toLowerCase() !== checkout.recipient.toLowerCase() || chain.amount.toString() !== checkout.amount ||
    chain.termsHash.toLowerCase() !== checkout.termsHash.toLowerCase() || chain.expiry <= BigInt(Math.floor(Date.now() / 1000))) {
    throw new HttpError("Register an open checkout with the same amount and payout wallet before linking it", 409, "checkout");
  }
  const storeExpiry = BigInt(Math.floor(checkout.expiresAt.getTime() / 1000));
  const merchantAvailableUntil = chain.expiry < storeExpiry ? new Date(Number(chain.expiry) * 1000) : checkout.expiresAt;
  const [linked] = await db.update(checkouts).set({ productId: product.id, merchantAvailableUntil }).where(and(
    eq(checkouts.id, checkout.id), eq(checkouts.orgId, orgId), eq(checkouts.status, "open"),
    gt(checkouts.expiresAt, new Date()), checkout.productId ? eq(checkouts.productId, product.id) : isNull(checkouts.productId),
  )).returning({ id: checkouts.id });
  if (!linked) throw new HttpError("Checkout changed. Reload the catalogue and try again.", 409, "checkout");
  return json({ ok: true });
}

export async function handleMerchantStore(request: Request, path: string[], method: string): Promise<Response> {
  if (path[0] === "public") {
    if (method !== "GET" || path.length !== 3 || !path[2]) throw unavailable();
    await rateLimit(request, "public.read");
    const telegram = new URL(request.url).searchParams.get("channel") === "telegram";
    const catalog = await publicMerchantStore(path[2], telegram);
    if (!catalog) throw unavailable();
    return json(catalog);
  }

  const db = getDb();
  if (method === "GET" && path.length === 1) {
    const session = await requireUser(request);
    const { orgId } = await orgFor(request, session.userId, "org.read");
    const [store] = await db.select().from(stores).where(eq(stores.orgId, orgId)).limit(1);
    return json(store ? await buildCatalog(store, { publicOnly: false }) : { store: null, products: [], telegramUrl: null });
  }

  if (method !== "POST" && method !== "PATCH") throw unavailable();
  const session = await requireCsrf(request);
  const { orgId } = await orgFor(request, session.userId, "commerce.write");
  const body = await readJson(request, { limit: 4096, allowEmpty: false });

  if (path.length === 1) {
    const values = storeDetails(body);
    if (method === "POST") {
      const slug = textField(body, "slug", SHOP_SLUG_MAX).toLowerCase();
      if (!SHOP_SLUG.test(slug)) throw new HttpError("Use letters and numbers separated by single hyphens for the shop link");
      const [store] = await db.insert(stores).values({ ...values, orgId, slug }).onConflictDoNothing().returning({ slug: stores.slug });
      if (!store) throw new HttpError("This workspace already has a shop or the shop link is taken", 409, "store_conflict");
      return json(store, 201);
    }
    const [updated] = await db.update(stores).set(values).where(eq(stores.orgId, orgId)).returning({ slug: stores.slug });
    if (!updated) throw unavailable();
    return json(updated);
  }

  if (path[1] !== "products") throw unavailable();
  if (path.length === 2 && method === "POST") {
    const values = listingDetails(body);
    const product = await db.transaction(async (tx) => {
      const [store] = await tx.select({ slug: stores.slug }).from(stores).where(eq(stores.orgId, orgId)).for("update");
      if (!store) throw unavailable();
      const [total] = await tx.select({ value: count() }).from(products).where(catalogProducts(orgId));
      if (total && total.value >= maxProducts) throw new HttpError("This shop has reached its 100-listing limit", 409, "catalog_limit");
      const [row] = await tx.insert(products).values({ ...values, orgId, slug: store.slug, active: false, merchantListing: true }).returning({ id: products.id });
      return row;
    });
    return json(product, 201);
  }

  if (!path[2] || !isUuid(path[2])) throw unavailable();
  if (path.length === 3 && method === "PATCH") {
    const values = Object.keys(body).length === 1 && typeof body.active === "boolean" ? { active: body.active } : listingDetails(body);
    const [row] = await db.update(products).set(values).where(and(catalogProducts(orgId), eq(products.id, path[2]))).returning({ id: products.id });
    if (!row) throw unavailable();
    return json(row);
  }
  if (path.length === 4 && path[3] === "checkout" && method === "POST") return attachCheckout(orgId, await findProduct(orgId, path[2]), body);
  throw unavailable();
}

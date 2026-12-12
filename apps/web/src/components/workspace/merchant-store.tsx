"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { formatTokenAmount } from "@/lib/money";
import { Alert, Button, CopyButton, EmptyState, ErrorState, Field, LoadingBlock, Money } from "@/components/ui";
import { api, errorText } from "@/lib/http";
import { shopPath, type StoreCatalog, type StoreDetails, type StoreProduct } from "@/lib/merchant-store";
import { useApiQuery, useMe } from "@/lib/queries";

const storeEndpoint = "/api/v1/merchant-store";
const productEndpoint = `${storeEndpoint}/products`;

function EditorForm({ children, label, saveLabel, cancel, save }: {
  children: ReactNode;
  label: string;
  saveLabel: string;
  cancel?: () => void;
  save: (data: FormData) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await save(data);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card grid gap-4 p-5" onSubmit={(event) => void submit(event)}>
      <h2 className="font-display text-2xl">{label}</h2>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">{children}</fieldset>
      {error ? <Alert>{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy} disabled={busy}>{saveLabel}</Button>
        {cancel ? <Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button> : null}
      </div>
    </form>
  );
}

function ShopEditor({ shop, onSaved, cancel }: { shop?: StoreDetails; onSaved: () => Promise<void>; cancel?: () => void }) {
  return (
    <EditorForm label={shop ? "Shop settings" : "Create your shop"} saveLabel={shop ? "Save settings" : "Create shop"} cancel={cancel}
      save={async (form) => {
        await api(storeEndpoint, { method: shop ? "PATCH" : "POST", body: JSON.stringify({
          slug: form.get("slug"), name: form.get("name"), description: form.get("description"), telegramEnabled: form.has("telegram"),
        }) });
        await onSaved();
      }}
    >
      <Field label="Shop name"><input className="input" name="name" required maxLength={80} defaultValue={shop?.name} /></Field>
      {shop ? null : <Field label="Shop address" hint="Letters, numbers and hyphens. This becomes your public link.">
        <input className="input" name="slug" required maxLength={48} pattern="[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*" autoCapitalize="none" spellCheck={false} />
      </Field>}
      <Field label="Shop description"><textarea className="textarea" name="description" maxLength={400} rows={3} defaultValue={shop?.description} /></Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="telegram" className="mt-1" defaultChecked={shop?.telegramEnabled} />
        <span>Show published physical products in the Telegram bot</span>
      </label>
    </EditorForm>
  );
}

function ProductEditor({ item, onSaved, cancel }: { item?: StoreProduct; onSaved: () => Promise<void>; cancel: () => void }) {
  return (
    <EditorForm label={item ? "Edit product" : "Add a product"} saveLabel="Save product" cancel={cancel}
      save={async (form) => {
        await api(item ? `${productEndpoint}/${item.id}` : productEndpoint, {
          method: item ? "PATCH" : "POST", body: JSON.stringify(Object.fromEntries(form)),
        });
        await onSaved();
      }}
    >
      <Field label="Product name"><input className="input" name="name" required maxLength={80} defaultValue={item?.name} /></Field>
      <Field label="Description"><textarea className="textarea" name="description" maxLength={600} rows={3} defaultValue={item?.description} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Price in tUSD8">
          <input className="input" name="price" inputMode="decimal" required maxLength={40} defaultValue={item ? formatTokenAmount(BigInt(item.price)) : ""} />
        </Field>
        <Field label="Product type">
          <select className="select" name="kind" required defaultValue={item?.kind ?? ""}>
            <option value="" disabled>Select product type</option>
            <option value="physical">Physical product</option>
            <option value="digital">Digital product or service</option>
          </select>
        </Field>
      </div>
    </EditorForm>
  );
}

function ProductCard({ item, onChanged, edit }: { item: StoreProduct; onChanged: () => Promise<void>; edit: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`${productEndpoint}/${item.id}`, { method: "PATCH", body: JSON.stringify({ active: !item.active }) });
      await onChanged();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="card grid min-w-0 gap-3 p-4">
      <div>
        <p className="text-sm text-muted">{item.active ? "Published" : "Hidden"} · {item.kind === "physical" ? "Physical" : "Digital"}</p>
        <h3 className="font-display mt-1 break-words text-2xl">{item.name}</h3>
        <p className="mt-2 font-semibold"><Money base={item.price} /></p>
      </div>
      {item.payPath ? <Link className="w-fit text-sm text-teal underline" href={item.payPath}>View linked checkout</Link> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" small onClick={edit}>Edit</Button>
        <Button variant="ghost" small disabled={busy} loading={busy} onClick={() => void toggle()}>{item.active ? "Hide" : "Publish"}</Button>
        <Button variant="ghost" small aria-expanded={linking} onClick={() => setLinking(!linking)}>Link checkout</Button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {linking ? <EditorForm label="Link a registered checkout" saveLabel="Link checkout" cancel={() => setLinking(false)} save={async (form) => {
        await api(`${productEndpoint}/${item.id}/checkout`, { method: "POST", body: JSON.stringify({ checkout: form.get("checkout") }) });
        await onChanged();
        setLinking(false);
      }}>
        <Field label="Checkout path" hint="Register a checkout of the same amount in Studio Checkout. Every link can be paid once.">
          <input className="input" name="checkout" placeholder="/pay/…" maxLength={256} required />
        </Field>
        <Link href="/studio/checkout" className="w-fit text-sm text-teal underline">Open Studio Checkout</Link>
      </EditorForm> : null}
    </li>
  );
}

export function MerchantStoreSection() {
  const me = useMe();
  const query = useApiQuery<StoreCatalog>(["merchant-store", me.data?.organization?.id], storeEndpoint, Boolean(me.data?.user && me.data.organization));
  const [editor, setEditor] = useState<"shop" | "new" | StoreProduct | null>(null);
  if (me.isLoading || query.isLoading) return <LoadingBlock label="Loading shop" />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <EmptyState title="Sign in to open your shop" body="Your catalog belongs to your workspace."
    action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
  if (!me.data.organization) return <EmptyState title="Create your workspace" body="Create an organization in Studio Settings to manage its shop."
    action={<Link href="/studio/settings" className="btn btn-primary">Open Settings</Link>} />;
  if (query.isError) return <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} />;
  const catalog = query.data;
  if (!catalog) return <LoadingBlock label="Loading shop" />;
  const shop = catalog.store;
  async function refresh() {
    await query.refetch();
  }
  async function saved() {
    await refresh();
    setEditor(null);
  }
  if (!shop) return <div className="max-w-2xl"><ShopEditor onSaved={saved} /></div>;

  return (
    <div className="mx-auto grid max-w-5xl gap-6">
      <header className="card grid gap-4 p-5 sm:flex sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-display break-words text-3xl">{shop.name}</h2>
          {shop.description ? <p className="mt-2 max-w-prose break-words text-sm text-muted">{shop.description}</p> : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link className="btn btn-primary btn-small" href={shopPath(shop.slug)}>View public shop</Link>
            {catalog.telegramUrl ? <CopyButton value={catalog.telegramUrl} label="Copy Telegram link" /> : null}
          </div>
          {shop.telegramEnabled && !catalog.telegramUrl ? <p className="mt-2 text-sm text-muted">Telegram is waiting for the platform bot to be configured.</p> : null}
        </div>
        <Button variant="ghost" small onClick={() => setEditor("shop")}>Shop settings</Button>
      </header>
      {editor === "shop" ? <ShopEditor shop={shop} onSaved={saved} cancel={() => setEditor(null)} /> : null}
      <section aria-labelledby="shop-products" className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="shop-products" className="font-display text-3xl">Products</h2>
          <Button small onClick={() => setEditor("new")}>Add product</Button>
        </div>
        {editor !== null && editor !== "shop" ? (
          <ProductEditor key={typeof editor === "object" ? editor.id : "new"} item={typeof editor === "object" ? editor : undefined} onSaved={saved} cancel={() => setEditor(null)} />
        ) : null}
        {catalog.products.length === 0 ? <EmptyState title="Your catalog is empty" body="Add your first product, then publish it when it is ready." /> : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {catalog.products.map((item) => <ProductCard key={item.id} item={item} onChanged={refresh} edit={() => setEditor(item)} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

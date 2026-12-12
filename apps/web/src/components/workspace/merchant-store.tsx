"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUpRight, Package, Plus, Radio, Settings, Store } from "lucide-react";
import { formatTokenAmount } from "@/lib/money";
import { Alert, Button, CopyButton, EmptyState, ErrorState, Field, LoadingBlock, Money } from "@/components/ui";
import { api, errorText } from "@/lib/http";
import { shopPath, type StoreCatalog, type StoreDetails, type StoreProduct } from "@/lib/merchant-store";
import { useApiQuery, useMe } from "@/lib/queries";
import { MerchantCheckoutSetup } from "./merchant-checkout";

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

function ProductRow({ item, onChanged, edit, checkout }: {
  item: StoreProduct;
  onChanged: () => Promise<void>;
  edit: () => void;
  checkout: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    <li className="grid min-w-0 gap-3 px-4 py-4 sm:px-5">
      <div className="flex items-start gap-3">
        <span className="studio-task-icon"><Package aria-hidden size={18} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold">{item.name}</h3>
          <p className="mt-0.5 text-sm text-muted">{item.kind === "physical" ? "Physical" : "Digital"} · <Money base={item.price} /></p>
        </div>
        <span className="studio-product-status" data-published={item.active}>{item.active ? "Published" : "Hidden"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:pl-[3.3rem]">
        <Button variant="ghost" small onClick={edit} aria-label={`Edit ${item.name}`}>Edit</Button>
        <Button variant="ghost" small disabled={busy} loading={busy} onClick={() => void toggle()}
          aria-label={`${item.active ? "Hide" : "Publish"} ${item.name}`}>{item.active ? "Hide" : "Publish"}</Button>
        {item.payPath ? <Link className="btn btn-ghost btn-small" href={item.payPath}>View checkout</Link> : (
          <Button small onClick={checkout} aria-label={`Set up checkout for ${item.name}`}>Set up checkout</Button>
        )}
        {item.payPath ? <Button variant="ghost" small onClick={checkout} aria-label={`Add checkout for ${item.name}`}>Add checkout</Button> : null}
      </div>
      {error ? <Alert>{error}</Alert> : null}
    </li>
  );
}

type Editor = { kind: "shop" } | { kind: "product"; item?: StoreProduct } | { kind: "checkout"; item: StoreProduct };

export function MerchantStoreSection() {
  const me = useMe();
  const query = useApiQuery<StoreCatalog>(["merchant-store", me.data?.organization?.id], storeEndpoint, Boolean(me.data?.user && me.data.organization));
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (editor) editorRef.current?.focus();
  }, [editor]);

  function openEditor(next: Editor) {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setNotice("");
    setEditor(next);
  }
  function closeEditor() {
    setEditor(null);
    requestAnimationFrame(() => returnFocus.current?.focus());
  }

  if (me.isLoading || query.isLoading) return <LoadingBlock label="Loading shop" />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <EmptyState title="Sign in to open your shop" body="Connect your wallet to manage products."
    action={<Link href="/sign-in?next=%2Fstudio%2Fmerchant-store" className="btn btn-primary">Connect wallet</Link>} />;

  if (!me.data.organization) return (
    <div className="max-w-xl">
      <EditorForm label="Name your workspace" saveLabel="Continue to shop setup" save={async (form) => {
        await api("/api/v1/org", { method: "POST", body: JSON.stringify({ name: form.get("name") }) });
        await me.refetch();
      }}>
        <Field label="Workspace name"><input className="input" name="name" required maxLength={80} /></Field>
      </EditorForm>
    </div>
  );

  if (query.isError) return <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} />;
  const catalog = query.data;
  if (!catalog) return <LoadingBlock label="Loading shop" />;
  const shop = catalog.store;
  async function refresh() {
    await query.refetch();
  }
  async function saved(message: string) {
    await refresh();
    closeEditor();
    setNotice(message);
  }
  if (!shop) return <div className="max-w-xl"><ShopEditor onSaved={() => saved("Shop created.")} /></div>;

  const path = shopPath(shop.slug);
  const shareUrl = typeof window === "undefined" ? path : new URL(path, window.location.origin).href;

  return (
    <div className="grid gap-5">
      <header className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="studio-task-icon"><Store aria-hidden size={21} /></span>
          <div className="min-w-0">
            <h2 className="break-words font-display text-3xl">{shop.name}</h2>
            <Link href={path} className="break-all text-sm text-teal underline underline-offset-2">{path}</Link>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="btn btn-ghost btn-small" href={path}>Preview shop <ArrowUpRight aria-hidden size={15} /></Link>
          <Button small disabled={Boolean(editor)} onClick={() => openEditor({ kind: "product" })}><Plus aria-hidden size={17} /> Add product</Button>
        </div>
      </header>
      {notice ? <p role="status" className="text-sm font-medium text-emerald">{notice}</p> : null}
      {editor ? <div ref={editorRef} tabIndex={-1} className="scroll-mt-4 rounded-3xl">
        {editor.kind === "shop" ? <ShopEditor shop={shop} onSaved={() => saved("Shop settings saved.")} cancel={closeEditor} /> : null}
        {editor.kind === "product" ? <ProductEditor key={editor.item?.id ?? "new"} item={editor.item} onSaved={() => saved("Product saved.")} cancel={closeEditor} /> : null}
        {editor.kind === "checkout" ? <MerchantCheckoutSetup key={editor.item.id} item={editor.item}
          wallets={me.data.wallets ?? []} cancel={closeEditor} onLinked={() => saved("Checkout linked to your product.")} /> : null}
      </div> : null}
      <div className={`${editor ? "hidden" : "grid"} items-start gap-4 xl:grid-cols-[minmax(0,1fr)_16rem]`}>
        <section className="card min-w-0" aria-labelledby="shop-products">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
            <h2 id="shop-products" className="font-display text-2xl">Products</h2>
            <p className="text-sm text-muted">{catalog.products.filter((item) => item.active).length} published</p>
          </header>
          {catalog.products.length === 0 ? <p className="p-5 text-sm text-muted">Add your first product to start your catalogue.</p> : (
            <ul className="divide-y divide-line">
              {catalog.products.map((item) => <ProductRow key={item.id} item={item} onChanged={refresh}
                edit={() => openEditor({ kind: "product", item })}
                checkout={() => openEditor({ kind: "checkout", item })} />)}
            </ul>
          )}
        </section>
        <aside aria-label="Shop settings and sharing" className="card grid min-w-0 divide-y divide-line">
          <div className="grid justify-items-start gap-2 p-4">
            <h2 className="flex items-center gap-2 font-semibold"><Settings aria-hidden size={17} /> Shop settings</h2>
            {shop.description ? <p className="break-words text-sm text-muted">{shop.description}</p> : null}
            <Button variant="ghost" small onClick={() => openEditor({ kind: "shop" })}>Edit settings</Button>
            <CopyButton value={shareUrl} label="Copy shop link" />
          </div>
          <div className="grid justify-items-start gap-2 p-4">
            <h2 className="flex items-center gap-2 font-semibold"><Radio aria-hidden size={17} /> Telegram</h2>
            {catalog.telegramUrl ? <CopyButton value={catalog.telegramUrl} label="Copy Telegram link" /> : (
              <p className="text-sm text-muted">{shop.telegramEnabled ? "Waiting for the platform bot to be connected." : "Enable this channel in shop settings."}</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

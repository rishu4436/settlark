"use client";

import Link from "next/link";
import { Activity, ArrowRight, GitBranch, Link2, Store, Wallet } from "lucide-react";
import { ErrorState, LoadingBlock } from "@/components/ui";
import { type StoreCatalog } from "@/lib/merchant-store";
import { errorText } from "@/lib/http";
import { useApiQuery } from "@/lib/queries";
import { studioHref, type StudioSection } from "@/lib/nav";

const actions = [
  { id: "checkout", title: "Create a checkout link", detail: "Request a one-time payment.", icon: Link2 },
  { id: "workflows", title: "Manage workflows", detail: "Configure how a workflow settles.", icon: GitBranch },
  { id: "transactions", title: "Review activity", detail: "Check payments and settlements.", icon: Activity },
] as const;

function StoreProgress({ catalog, organization }: { catalog?: StoreCatalog; organization: boolean }) {
  const listings = catalog?.products ?? [];
  const published = listings.filter((item) => item.active);
  const available = published.filter((item) => item.payPath);
  const next = !organization ? { title: "Set up your workspace", detail: "Create an organization to open your merchant store.", link: "Create organization", href: "/studio/settings" } :
    !catalog?.store ? { title: "Open your merchant store", detail: "Give your business a public shop where customers can browse and pay.", link: "Create a shop", href: "/studio/merchant-store" } :
    listings.length === 0 ? { title: catalog.store.name, detail: "Add your first product to start building your catalogue.", link: "Add a product", href: "/studio/merchant-store" } :
    published.length === 0 ? { title: catalog.store.name, detail: "Publish a product when you’re ready for customers to see it.", link: "Review products", href: "/studio/merchant-store" } :
    available.length === 0 ? { title: catalog.store.name, detail: "Set up a checkout for a published product to start accepting payments.", link: "Set up checkout", href: "/studio/merchant-store" } :
    { title: catalog.store.name, detail: "Keep your catalogue and checkout links up to date.", link: "Manage shop", href: "/studio/merchant-store" };

  return (
    <section className="studio-feature grid items-center gap-6 p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <span className="studio-feature-icon"><Store aria-hidden size={20} /></span>
        <h2 className="mt-4 break-words font-display text-3xl sm:text-4xl">{next.title}</h2>
        <p className="studio-feature-copy mt-2 max-w-lg text-sm sm:text-base">{next.detail}</p>
        <Link className="studio-feature-action mt-5" href={next.href}>{next.link}<ArrowRight aria-hidden size={16} /></Link>
      </div>
      {catalog?.store ? (
        <dl className="studio-feature-stats grid grid-cols-2 gap-5 p-4 sm:p-5 md:grid-cols-1">
          <div><dt>Published products</dt><dd>{published.length}</dd></div>
          <div><dt>Products with checkout</dt><dd>{available.length}</dd></div>
        </dl>
      ) : null}
    </section>
  );
}

export function StudioHome({ orgId }: { orgId?: string }) {
  const catalog = useApiQuery<StoreCatalog>(["merchant-store", orgId], "/api/v1/merchant-store", Boolean(orgId));
  return (
    <div className="grid gap-7">
      {catalog.isLoading ? <LoadingBlock label="Loading store activity" /> : catalog.isError ?
        <ErrorState message={errorText(catalog.error)} onRetry={() => void catalog.refetch()} /> :
        <StoreProgress catalog={catalog.data} organization={Boolean(orgId)} />}
      <section aria-labelledby="studio-quick-actions">
        <h2 id="studio-quick-actions" className="font-display text-2xl">Quick actions</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {actions.map(({ id, title, detail, icon: Icon }) => (
            <Link key={id} className="studio-task" href={studioHref(id)}>
              <span className="studio-task-icon"><Icon aria-hidden size={20} /></span>
              <span className="min-w-0">
                <span className="block font-semibold">{title}</span>
                <span className="mt-1 block text-sm text-muted">{detail}</span>
              </span>
              <ArrowRight aria-hidden className="ml-auto shrink-0 text-muted" size={16} />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

const welcomeSteps = [
  { title: "Create your shop", detail: "Give customers one storefront link.", icon: Store },
  { title: "Publish products", detail: "Choose what goes on sale and when.", icon: GitBranch },
  { title: "Set up checkout", detail: "Connect a product to a wallet payment.", icon: Link2 },
] as const;

export function StudioSignIn({ section }: { section: StudioSection }) {
  const merchant = section === "merchant-store" || section === "overview";
  return (
    <div className={`grid gap-4 ${merchant ? "lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]" : "max-w-2xl"}`}>
      <section className="studio-feature p-6 sm:p-8">
        <span className="studio-feature-icon"><Wallet aria-hidden size={20} /></span>
        <h2 className="mt-4 font-display text-3xl sm:text-4xl">Open your workspace</h2>
        <p className="studio-feature-copy mt-3 max-w-sm text-sm sm:text-base">Connect your wallet and sign a message to sign in to SETTLARK.</p>
        <Link href={`/sign-in?next=${encodeURIComponent(studioHref(section))}`} className="studio-feature-action mt-6">
          Connect wallet <ArrowRight aria-hidden size={16} />
        </Link>
      </section>
      {merchant ? (
        <section aria-label="Merchant store setup" className="card grid content-center gap-4 p-5 sm:p-6">
          {welcomeSteps.map(({ title, detail, icon: Icon }) => (
            <div className="flex items-center gap-3" key={title}>
              <span className="studio-task-icon"><Icon aria-hidden size={18} /></span>
              <div><h3 className="font-semibold">{title}</h3><p className="mt-0.5 text-sm text-muted">{detail}</p></div>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

"use client";

import Link from "next/link";
import { PublicFrame } from "@/components/public-frame";
import { EmptyState, ErrorState, LoadingBlock, Money } from "@/components/ui";
import { ApiError, errorText } from "@/lib/http";
import { type StoreCatalog } from "@/lib/merchant-store";
import { useApiQuery } from "@/lib/queries";

export function MerchantStorePublic({ slug, telegram }: { slug: string; telegram: boolean }) {
  const query = useApiQuery<StoreCatalog>(["public-merchant-store", slug, telegram], `/api/v1/public/merchant-store/${encodeURIComponent(slug)}${telegram ? "?channel=telegram" : ""}`);
  const catalog = query.data;
  return (
    <PublicFrame>
      {query.isLoading ? <LoadingBlock label="Loading shop" /> : null}
      {query.error instanceof ApiError && query.error.status === 404 ?
        <EmptyState title="Shop unavailable" body="Check the link with the merchant." /> :
        query.isError ? <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /> : null}
      {catalog?.store ? (
        <div className="grid gap-6">
          <header className="card p-5 sm:p-7">
            <p className="text-sm text-muted">Aevum testnet</p>
            <h1 className="font-display mt-2 break-words text-4xl sm:text-5xl">{catalog.store.name}</h1>
            {catalog.store.description ? <p className="mt-3 whitespace-pre-line break-words text-muted">{catalog.store.description}</p> : null}
            {catalog.telegramUrl && !telegram ? <a className="btn btn-ghost btn-small mt-5" href={catalog.telegramUrl}>Open in Telegram</a> : null}
          </header>
          {catalog.products.length === 0 ? <EmptyState title="Nothing listed yet" body="Check back for new products." /> : (
            <ul aria-label="Shop products" className="grid gap-3">
              {catalog.products.map((item) => (
                <li key={item.id} className="card grid gap-3 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                  <div className="min-w-0">
                    <h2 className="font-display break-words text-2xl">{item.name}</h2>
                    {item.description ? <p className="mt-2 whitespace-pre-line break-words text-sm text-muted">{item.description}</p> : null}
                  </div>
                  <div className="grid justify-items-start gap-2 sm:justify-items-end">
                    <p className="font-semibold"><Money base={item.price} /></p>
                    {item.payPath ? <Link className="btn btn-primary btn-small" aria-label={`Checkout for ${item.name}`} href={item.payPath}>Checkout</Link> : (
                      <p className="text-sm text-muted">Checkout unavailable</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </PublicFrame>
  );
}

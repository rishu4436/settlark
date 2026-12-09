"use client";

import { PublicFrame } from "@/components/public-frame";
import { EmptyState, ErrorState, LoadingBlock, Money } from "@/components/ui";
import { errorText } from "@/lib/http";
import { useApiQuery } from "@/lib/queries";

type Product = { name: string; description: string; price: string; kind: string; payPath?: string | null };

export function StorePublic({ slug }: { slug: string }) {
  const query = useApiQuery<{ products: Product[] }>(["public-store", slug], `/api/v1/public/store/${encodeURIComponent(slug)}`);
  const products = query.data?.products ?? [];
  return (
    <PublicFrame>
      <p className="text-xs uppercase tracking-[0.14em] text-muted">Storefront</p>
      <h1 className="font-display mt-2 text-4xl">{slug}</h1>
      <div className="mt-6">
        {query.isLoading ? <LoadingBlock label="Loading storefront" /> : null}
        {query.isError ? <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /> : null}
        {query.data && products.length === 0 ? (
          <EmptyState title="Nothing listed" body="No active product uses this public name." />
        ) : null}
        {products.length > 0 ? (
          <ul className="grid gap-3">
            {products.map((product) => (
              <li key={`${product.name}-${product.price}`} className="card p-4">
                <h2 className="font-display text-2xl">{product.name}</h2>
                <p className="mt-1 text-sm text-muted">{product.description || "No description."}</p>
                <p className="mt-3 text-sm">
                  <Money base={product.price} /> · {product.kind}
                </p>
                {product.payPath ? (
                  <a className="btn btn-primary mt-3" href={product.payPath}>Pay this product</a>
                ) : (
                  <p className="mt-3 text-sm text-muted">This listing has no pay link yet. The merchant can attach a recipient when publishing it.</p>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </PublicFrame>
  );
}

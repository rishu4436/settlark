"use client";

import { useAppConfig } from "@/lib/queries";
import { ErrorState, LoadingBlock } from "./ui";
import { errorText } from "@/lib/http";

const CONTRACTS = [
  ["checkout", "Checkout"],
  ["escrow", "Workflow escrow"],
  ["claim", "Claim escrow"],
  ["batch", "Batch payout"],
  ["subscription", "Subscription"],
] as const;

export function SecurityConfig() {
  const config = useAppConfig();
  if (config.isLoading) return <LoadingBlock label="Loading deployment" />;
  if (config.isError || !config.data) return <ErrorState message={errorText(config.error)} onRetry={() => void config.refetch()} />;
  const data = config.data;
  return (
    <section className="card p-5">
      <h2 className="font-display text-2xl">This deployment</h2>
      <p className="mt-2 text-sm text-muted">
        Chain {data.chainId}. Empty addresses are not deployed. The UI will not substitute one.
      </p>
      <ul className="mt-4 grid gap-2 text-sm">
        {CONTRACTS.map(([key, label]) => (
          <li key={key} className="flex items-center justify-between gap-3 border-b border-line py-2">
            <span>{label}</span>
            <span className="break-all text-right text-muted">{data.contracts[key] || "Contract not deployed"}</span>
          </li>
        ))}
      </ul>
      {data.capabilities ? (
        <ul className="mt-4 grid gap-1 text-sm text-muted">
          {Object.entries(data.capabilities).map(([key, value]) => (
            <li key={key}>
              {key}: {value}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

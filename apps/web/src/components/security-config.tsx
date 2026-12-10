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
    <section className="mk-fact mk-deploy" aria-label="Deployment">
      <header>
        <strong>Chain {data.chainId}</strong>
      </header>
      <dl>
        {CONTRACTS.map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd className="break-all">{data.contracts[key] || "Not deployed"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

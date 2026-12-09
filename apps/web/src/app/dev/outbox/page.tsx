"use client";

import { PublicFrame } from "@/components/public-frame";
import { EmptyState, ErrorState, LoadingBlock } from "@/components/ui";
import { errorText } from "@/lib/http";
import { formatWhen } from "@/lib/money";
import { useApiQuery } from "@/lib/queries";

type Message = { id: string; toAddress: string; subject: string; body: string; createdAt: string };

export default function OutboxPage() {
  const query = useApiQuery<{ messages: Message[]; label?: string }>(["outbox"], "/api/v1/dev/outbox");
  return (
    <PublicFrame>
      <h1 className="font-display text-4xl">Local dev mail catcher. These messages were not delivered.</h1>
      <p className="mt-3 text-sm text-muted">{query.data?.label ?? "Local dev mail catcher. These messages were not delivered."}</p>
      <div className="mt-6">
        {query.isLoading ? <LoadingBlock label="Loading outbox" /> : null}
        {query.isError ? <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /> : null}
        {query.data && query.data.messages.length === 0 ? <EmptyState title="No messages" body="The catcher is empty. Nothing was delivered to an inbox." /> : null}
        {query.data && query.data.messages.length > 0 ? (
          <ul className="grid gap-3">
            {query.data.messages.map((message) => (
              <li key={message.id} className="card p-4">
                <p className="text-xs text-muted">{formatWhen(message.createdAt)}</p>
                <h2 className="mt-1 font-medium">{message.subject}</h2>
                <p className="text-sm text-muted">To {message.toAddress}</p>
                <pre className="mt-3 whitespace-pre-wrap text-sm">{message.body}</pre>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </PublicFrame>
  );
}

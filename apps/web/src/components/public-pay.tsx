"use client";

import { PayAction } from "@/components/pay-action";
import { PublicFrame } from "@/components/public-frame";
import { EmptyState, ErrorState, LoadingBlock, Money, TxLink } from "@/components/ui";
import { errorText } from "@/lib/http";
import { formatWhen, shortAddress } from "@/lib/money";
import { useApiQuery } from "@/lib/queries";
import type { InvoiceLine } from "@/lib/types";

type InvoicePayload = {
  invoice: {
    id: string;
    number: string;
    status: string;
    amount: string;
    recipient: string;
    chainId: number;
    memo: string;
    paymentId: string | null;
    termsHash: string | null;
    dueAt: string | null;
    txHash: string | null;
  };
  lines: InvoiceLine[];
  checkout: string | null;
  token: string;
};

type CheckoutPayload = {
  checkout: {
    id: string;
    amount: string;
    recipient: string;
    chainId: number;
    status: string;
    expiresAt: string;
    paymentId: string | null;
    paymentRef: string | null;
    termsHash: string | null;
  };
  contract: string | null;
};

export function InvoicePublic({ token }: { token: string }) {
  const query = useApiQuery<InvoicePayload>(["public-invoice", token], `/api/v1/public/invoices/${token}`);
  return (
    <PublicFrame>
      <p className="text-xs uppercase tracking-[0.14em] text-muted">Invoice</p>
      {query.isLoading ? <LoadingBlock label="Loading invoice" /> : null}
      {query.isError ? <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /> : null}
      {query.data ? <InvoiceBody data={query.data} /> : null}
    </PublicFrame>
  );
}

function InvoiceBody({ data }: { data: InvoicePayload }) {
  const invoice = data.invoice;
  const lines = data.lines ?? [];
  return (
    <article className="mt-3 grid gap-5">
      <header>
        <h1 className="font-display text-4xl">{invoice.number}</h1>
        <p className="mt-2 text-sm text-muted">Status {invoice.status}. Chain {invoice.chainId}.</p>
      </header>
      <p className="num text-4xl">
        <Money base={invoice.amount} />
      </p>
      <dl className="grid gap-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Recipient</dt>
          <dd title={invoice.recipient}>{shortAddress(invoice.recipient)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Due</dt>
          <dd>{formatWhen(invoice.dueAt)}</dd>
        </div>
      </dl>
      {invoice.memo ? <p className="text-sm">{invoice.memo}</p> : null}
      {lines.length === 0 ? (
        <EmptyState title="No lines" body="The invoice record did not include line items." />
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Invoice lines</caption>
          <thead>
            <tr className="border-b border-line">
              <th className="py-2" scope="col">Description</th>
              <th className="py-2" scope="col">Qty</th>
              <th className="py-2" scope="col">Unit</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id ?? line.description} className="border-b border-line">
                <td className="py-2">{line.description}</td>
                <td className="num py-2">{line.quantity}</td>
                <td className="num py-2">{line.unitPrice} base</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {invoice.txHash ? <TxLink hash={invoice.txHash} chainId={invoice.chainId} /> : null}
      {invoice.status === "draft" || !invoice.paymentId ? (
        <EmptyState title="Not payable yet" body="This invoice is not issued, so there is no payment id to sign." />
      ) : (
        <PayAction
          kind="invoice"
          id={invoice.id}
          paymentId={invoice.paymentId}
          merchant={invoice.recipient}
          termsHash={invoice.termsHash ?? null}
          amount={invoice.amount}
          apiToken={data.token}
          checkoutAddress={data.checkout}
          alreadyConfirmed={invoice.status === "paid"}
        />
      )}
    </article>
  );
}

export function CheckoutPublic({ token }: { token: string }) {
  const query = useApiQuery<CheckoutPayload>(["public-checkout", token], `/api/v1/public/checkouts/${token}`);
  return (
    <PublicFrame>
      <p className="text-xs uppercase tracking-[0.14em] text-muted">Checkout</p>
      {query.isLoading ? <LoadingBlock label="Loading checkout" /> : null}
      {query.isError ? <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /> : null}
      {query.data ? (
        <article className="mt-3 grid gap-4">
          <h1 className="font-display text-4xl">
            <Money base={query.data.checkout.amount} />
          </h1>
          <p className="text-sm text-muted">
            Status {query.data.checkout.status}. Payee {shortAddress(query.data.checkout.recipient)}. Expires {formatWhen(query.data.checkout.expiresAt)}.
          </p>
          <PayAction
            kind="checkout"
            id={query.data.checkout.id}
            paymentId={query.data.checkout.paymentId}
            merchant={query.data.checkout.recipient}
            termsHash={query.data.checkout.termsHash ?? null}
            amount={query.data.checkout.amount}
            checkoutAddress={query.data.contract}
          />
        </article>
      ) : null}
    </PublicFrame>
  );
}

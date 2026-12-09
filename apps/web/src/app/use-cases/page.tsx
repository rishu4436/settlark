import type { Metadata } from "next";
import Link from "next/link";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Use cases" };

const CASES = [
  {
    title: "Freelancer",
    body: "Draft an invoice with a description, a quantity, and a unit price. Issue it, register the payment id from the recipient wallet, and send the public link. The client pays tUSD8 to that recipient. You see confirmed only after SETTLARK verifies the chain log.",
  },
  {
    title: "Merchant",
    body: "Create a checkout with an amount, a recipient, and an optional HTTPS success URL. The link is /pay followed by the public token. A storefront page can list a product name and price. It does not invent a payment id. Buyers pay a checkout the merchant registered.",
  },
  {
    title: "Agent builder",
    body: "Compose a workflow from input, quote, execute, validate, fallback, aggregate, settle, and deliver. Sandbox runs are labelled Sandbox and move no tokens. A real order is a separate POST to /api/v1/orders on the Aevum ledger. Provider routing stays inside caps you approve.",
  },
];

export default function UseCasesPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <h1 className="font-display text-5xl">Use cases</h1>
        <p className="mt-4 max-w-2xl text-muted">Three jobs the desk is built for. Each one ends in a signature you make, or in a sandbox that never asks for one.</p>
        <div className="mt-8 grid gap-4">
          {CASES.map((item) => (
            <section key={item.title} className="card p-5">
              <h2 className="font-display text-3xl">{item.title}</h2>
              <p className="mt-3 max-w-3xl text-muted">{item.body}</p>
            </section>
          ))}
        </div>
        <Link href="/sign-in" className="btn btn-primary mt-8">
          Get started
        </Link>
      </article>
    </SiteFrame>
  );
}

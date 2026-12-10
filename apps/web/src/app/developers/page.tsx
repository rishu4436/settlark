import type { Metadata } from "next";
import Link from "next/link";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Developers" };

export default function DevelopersPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <h1 className="font-display text-5xl">Developer quickstart</h1>
        <p className="mt-4 max-w-2xl text-muted">The browser wallet signs. The API stores the commercial record and verifies receipts. Keys are shown once in the workspace. This page does not embed a live secret.</p>
        <ol className="mt-8 grid gap-4">
          <li className="card p-5">
            <h2 className="font-display text-2xl">1. SIWE</h2>
            <p className="mt-2 text-sm text-muted">POST /api/v1/auth/challenge with address and chainId. Sign the returned message with personal_sign. POST /api/v1/auth/verify with message and signature. The session cookie is httpOnly. The sl_csrf cookie is readable.</p>
          </li>
          <li className="card p-5">
            <h2 className="font-display text-2xl">2. Organization</h2>
            <p className="mt-2 text-sm text-muted">POST /api/v1/org with name. Later calls that need a tenant return “Create an organization first” until this exists. Send header x-settlark-csrf on mutating requests, with credentials included.</p>
          </li>
          <li className="card p-5">
            <h2 className="font-display text-2xl">3. Key</h2>
            <p className="mt-2 text-sm text-muted">Create a key from the workspace Developers section. The token is returned once. The list shows a prefix, scopes, and revoke state. Revoke with POST /api/v1/keys/:id/revoke.</p>
          </li>
          <li className="card p-5">
            <h2 className="font-display text-2xl">4. Confirm a payment</h2>
            <p className="mt-2 text-sm text-muted">After the payer’s transaction is mined, POST /api/v1/payments/confirm with kind, id, and txHash. A 202 body with status confirming is not confirmed. Status confirmed is the only confirmed state, and today that check is implemented for invoices.</p>
          </li>
        </ol>
        <pre className="mt-8 overflow-x-auto rounded-2xl border border-line bg-card p-4 text-sm text-muted">{`POST /api/v1/auth/challenge
{ "address": "0x…", "chainId": 44005 }

POST /api/v1/payments/confirm
{ "kind": "invoice", "id": "<invoice uuid>", "txHash": "0x…" }`}</pre>
        <Link href="/developers/mcp" className="btn btn-ghost mt-6">
          Hosted MCP
        </Link>
        <Link href="/studio/developers" className="btn btn-primary mt-6">
          Open the workspace
        </Link>
      </article>
    </SiteFrame>
  );
}

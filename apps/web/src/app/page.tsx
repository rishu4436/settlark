import type { Metadata } from "next";
import Link from "next/link";
import { ReferralCapture } from "@/components/referral-capture";
import { SettlementBars } from "@/components/settlement-bars";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Money without boundaries" };

const STEPS = [
  ["01", "Terms", "An invoice or checkout stores an amount, a recipient, and a payment id. Nothing is marked paid at this step."],
  ["02", "Your signature", "The payer approves tUSD8 and calls the checkout contract. SETTLARK never holds a signing key."],
  ["03", "Direct settlement", "Checkout sends tokens to the merchant. The contract does not keep a balance for that payment."],
  ["04", "Verified", "Confirmed means the API matched the Paid log after five blocks. A wallet popup is not confirmation."],
];

const CASES = [
  ["Freelancers", "Issue a draft, share the public invoice, and get paid to the recipient wallet you named.", "/use-cases"],
  ["Merchants", "Open a checkout link or list a fixed-price product. The buyer pays the address you set.", "/use-cases"],
  ["Agent builders", "Draw a capped workflow, sandbox it, then place a real order only when you mean to.", "/use-cases"],
];

export default async function HomePage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return (
    <SiteFrame>
      {ref ? <ReferralCapture code={ref} /> : null}
      <section className="mx-auto grid max-w-page items-end gap-10 px-4 py-16 lg:grid-cols-[1.2fr_0.8fr]">
        <div>
          <p className="text-sm text-teal">Settlement operating system</p>
          <h1 className="font-display mt-3 text-5xl leading-[1.05] sm:text-7xl">Money without boundaries.</h1>
          <p className="mt-6 max-w-xl text-lg text-muted">
            SETTLARK settles invoices, storefront checkouts, payroll drafts, and capped agent workflows on Aevum. You sign every transfer. Testnet units are not cash.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/sign-in" className="btn btn-primary">
              Get started
            </Link>
            <Link href="/how-it-works" className="btn btn-ghost">
              How settlement works
            </Link>
          </div>
        </div>
        <SettlementBars />
      </section>
      <section className="mx-auto max-w-page px-4">
        <h2 className="font-display text-3xl">How a settlement works</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-4">
          {STEPS.map(([index, title, body]) => (
            <li key={index} className="card p-4">
              <p className="num text-sm text-teal">{index}</p>
              <h3 className="mt-2 font-display text-2xl">{title}</h3>
              <p className="mt-2 text-sm text-muted">{body}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="mx-auto mt-16 max-w-page px-4">
        <h2 className="font-display text-3xl">Use cases</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {CASES.map(([title, body, href]) => (
            <article key={title} className="card p-5">
              <h3 className="font-display text-2xl">{title}</h3>
              <p className="mt-2 text-sm text-muted">{body}</p>
              <Link href={href} className="mt-4 inline-block text-sm text-teal">
                Read the case
              </Link>
            </article>
          ))}
        </div>
      </section>
      <section className="mx-auto mt-16 grid max-w-page gap-4 px-4 lg:grid-cols-2">
        <article className="card p-5">
          <h2 className="font-display text-3xl">Trust, with limits</h2>
          <p className="mt-3 text-sm text-muted">
            Checkout does not custody merchant funds. Claims are recipient-bound, not bearer links. An application pause does not revoke an agent on-chain. SLP points are not a token, prize, or yield.
          </p>
          <Link href="/security" className="mt-4 inline-block text-sm text-teal">
            Security and limits
          </Link>
        </article>
        <article className="card p-5">
          <p className="text-xs uppercase tracking-[0.14em] text-muted">Pricing hypotheses, not a live offer</p>
          <h2 className="font-display mt-2 text-3xl">Free, Pro, Business</h2>
          <p className="mt-3 text-sm text-muted">Free + 1% fee. Pro $29 + 0.5%. Business $99 + 0.25%. Nothing on this testnet is billed.</p>
          <Link href="/pricing" className="mt-4 inline-block text-sm text-teal">
            See the hypotheses
          </Link>
        </article>
      </section>
      <section className="mx-auto mt-16 grid max-w-page gap-4 px-4 lg:grid-cols-2">
        <article className="card p-5">
          <h2 className="font-display text-3xl">Developer quickstart</h2>
          <p className="mt-3 text-sm text-muted">Sign in with SIWE, create an organization, then mint an API key that is shown once. Mutating calls send the sl_csrf cookie as x-settlark-csrf.</p>
          <Link href="/developers" className="mt-4 inline-block text-sm text-teal">
            Open the quickstart
          </Link>
        </article>
        <article className="card p-5">
          <h2 className="font-display text-3xl">Rewards, not a coin</h2>
          <p className="mt-3 text-sm text-muted">SLP are non-transferable application points. There is no token, prize, or yield claim. Opt in with an alias if you want a public leaderboard row.</p>
          <Link href="/rewards-program" className="mt-4 inline-block text-sm text-teal">
            Read the point rules
          </Link>
        </article>
      </section>
    </SiteFrame>
  );
}

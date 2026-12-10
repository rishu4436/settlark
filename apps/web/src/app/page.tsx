import type { Metadata } from "next";
import Link from "next/link";
import { ReferralCapture } from "@/components/referral-capture";
import { SiteFrame } from "@/components/site-frame";
import { Identicon } from "@/components/identity";
import { MarkLoop } from "@/components/mark-loop";
import { SettlarkMark } from "@/components/settlark-mark";
import { ComingSoonBadge } from "@/components/pay-later";

export const metadata: Metadata = { title: "Bill anyone by @name. Get paid to your wallet." };

const STEPS = [
  ["Sign in with your wallet", "No email or password. One signature opens your desk."],
  ["Claim your @name", "Lowercase, 3–20 characters, yours alone. People bill and pay you by it."],
  ["Send the bill", "Type @name or paste 0x. The slip updates as you type, then lands in their Received tab."],
  ["They pay in two taps", "One card, the full cost upfront, one network. The receipt links to the explorer."],
];

const POINTS = [
  ["Full cost upfront", "The payer sees the invoice total and the network fee before signing. SETTLARK adds no invoice fee."],
  ["One network, no picker", "Everything settles in tUSD8 on Aevum testnet through the Checkout contract. Nothing to choose, nothing to bridge."],
  ["Your signature is the confirmation", "No email codes. Funds go straight from payer to payee; SETTLARK never holds them."],
];

const EXAMPLE = "0x5b38da6a701c568545dcfcb03fcb875f56beddc4";
const EXAMPLE_TO = "0xab8483f64d9c6d1ecf9b849ae677dd3315835cb2";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return (
    <SiteFrame>
      {ref ? <ReferralCapture code={ref} /> : null}
      <section className="mx-auto grid max-w-page items-center gap-12 px-4 py-14 lg:grid-cols-[1.15fr_0.85fr] lg:py-20">
        <div>
          <div className="mb-5"><MarkLoop /></div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald">Wallet-first invoicing · Aevum testnet</p>
          <h1 className="mt-4 font-display text-5xl leading-[1.02] sm:text-7xl">
            Bill anyone by <span className="italic text-emerald">@name</span>.
            <br /> Get paid to your wallet.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted">SETTLARK turns a wallet into an account: claim a username, send invoices to @names or addresses, and get paid in tUSD8 with a verifiable on-chain receipt.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/sign-in" className="btn btn-primary">Connect wallet</Link>
            <Link href="/how-it-works" className="btn btn-ghost">How settlement works</Link>
          </div>
        </div>
        <figure className="slip mx-auto w-full max-w-sm rotate-[1.2deg] overflow-hidden" aria-label="Example invoice">
          <div className="flex items-center justify-between border-b border-dashed border-line px-5 py-3 text-xs text-muted">
            <span className="font-semibold uppercase tracking-[0.2em]">Invoice</span>
            <span className="chip chip-sent">Sent</span>
          </div>
          <div className="grid justify-items-center gap-2 px-5 py-6 text-center">
            <Identicon address={EXAMPLE} size={48} />
            <p className="text-sm text-muted"><strong className="text-ink">@mira_designs</strong> is requesting</p>
            <p className="num text-5xl">240 <span className="text-xl">tUSD8</span></p>
            <p className="text-sm italic text-muted">“Brand kit, round two. Thank you!”</p>
            <p className="flex items-center gap-1.5 text-xs text-muted">Billed to <Identicon address={EXAMPLE_TO} size={16} /> @oak_and_co</p>
          </div>
          <div className="mx-5 mb-5 rounded-xl bg-raised p-3 text-xs">
            <div className="flex justify-between"><span className="text-muted">SETTLARK fee</span><span>0</span></div>
            <div className="flex justify-between"><span className="text-muted">Network fee</span><span>shown before you sign</span></div>
          </div>
          <div className="slip-tear" aria-hidden />
          <figcaption className="sr-only">Illustration only. Example names, not real users.</figcaption>
        </figure>
      </section>

      <section className="mx-auto max-w-page px-4" aria-labelledby="how-h">
        <h2 id="how-h" className="font-display text-3xl">From wallet to paid, in four moves</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-4">
          {STEPS.map(([title, body], index) => (
            <li key={title} className="card p-5">
              <p className="num text-sm text-emerald">0{index + 1}</p>
              <h3 className="mt-2 font-display text-xl">{title}</h3>
              <p className="mt-2 text-sm text-muted">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto mt-16 grid max-w-page gap-4 px-4 md:grid-cols-3" aria-label="Why SETTLARK">
        {POINTS.map(([title, body]) => (
          <article key={title} className="border-l-2 border-emerald pl-4">
            <h3 className="font-display text-2xl">{title}</h3>
            <p className="mt-2 text-sm text-muted">{body}</p>
          </article>
        ))}
      </section>

      <section className="mx-auto mt-16 max-w-page px-4" aria-labelledby="pl-teaser-h">
        <Link href="/pay-later" className="pl-teaser" data-testid="pay-later-teaser">
          <SettlarkMark size={64} state="receiving" />
          <span className="grid gap-1.5">
            <span className="flex flex-wrap items-center gap-2">
              <span id="pl-teaser-h" className="font-brand text-xl font-bold">Pay now. Settle later.</span>
              <ComingSoonBadge className="pl-badge-lg" />
            </span>
            <span className="pl-teaser-sub">Pay up to $500 later, without spending or selling your stocks or crypto.</span>
          </span>
          <span className="pl-teaser-cta">Learn more →</span>
        </Link>
      </section>

      <section className="mx-auto mt-16 grid max-w-page gap-4 px-4 lg:grid-cols-2">
        <article className="card p-5">
          <h2 className="font-display text-3xl">Trust, with limits</h2>
          <p className="mt-3 text-sm text-muted">Checkout does not custody funds. Payments are marked paid only after SETTLARK matches the Paid event five blocks deep. Testnet tokens have no cash value.</p>
          <Link href="/security" className="mt-4 inline-block text-sm text-teal">Security and limits</Link>
        </article>
        <article className="card p-5">
          <h2 className="font-display text-3xl">Advanced tools</h2>
          <p className="mt-3 text-sm text-muted">Checkouts, storefronts, payroll drafts and capped agent workflows still live in the studio for power users and developers.</p>
          <Link href="/developers" className="mt-4 inline-block text-sm text-teal">Developer quickstart</Link>
        </article>
      </section>
    </SiteFrame>
  );
}

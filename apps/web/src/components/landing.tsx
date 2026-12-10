import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  FileText,
  Lock,
  Receipt,
  RefreshCw,
  Sparkles,
  Wallet,
  Zap,
} from "lucide-react";
import { Identicon } from "./identity";
import { Wordmark } from "./logo";
import { PaymentStory } from "./payment-story";
import { ComingSoonBadge } from "./pay-later";
import { CryptoCardTeaser } from "./crypto-card";
import { SettlarkMark } from "./settlark-mark";

const NAV = [
  ["/how-it-works", "How it works"],
  ["/use-cases", "Use cases"],
  ["/security", "Security"],
  ["/developers", "Developers"],
  ["/rewards-program", "Rewards"],
  ["/faq", "FAQ"],
] as const;

const FROM = "0x5b38da6a701c568545dcfcb03fcb875f56beddc4";
const TO = "0xab8483f64d9c6d1ecf9b849ae677dd3315835cb2";

export function Landing() {
  return (
    <div className="land">
      <header className="land-header">
        <Wordmark />
        <nav className="land-links" aria-label="Primary">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="land-actions">
          <Link href="/sign-in" className="btn btn-ghost btn-small">
            Sign in
          </Link>
          <Link href="/app" className="btn btn-primary btn-small">
            Open app <ArrowRight aria-hidden className="h-4 w-4" />
          </Link>
        </div>
        <details className="land-menu">
          <summary>Menu</summary>
          <nav aria-label="Mobile">
            {NAV.map(([href, label]) => (
              <Link key={href} href={href}>
                {label}
              </Link>
            ))}
          </nav>
        </details>
      </header>

      <section className="land-hero" aria-labelledby="land-title">
        <div className="land-copy">
          <p className="land-kicker">Wallet · Invoicing · On-chain payments</p>
          <h1 id="land-title">
            Bill anyone by <em>@name</em>.
            <br />
            Get paid to your wallet.
          </h1>
          <p className="land-lede">
            Wallet-first invoicing, programmable commerce, and on-chain settlement — built for creators, teams, and modern businesses.
          </p>
          <div className="land-cta">
            <Link href="/sign-in" className="btn btn-primary">
              <Wallet aria-hidden className="h-4 w-4" /> Connect wallet <ArrowRight aria-hidden className="h-4 w-4" />
            </Link>
            <Link href="/how-it-works" className="btn btn-ghost">
              <span className="land-play" aria-hidden /> See how it works
            </Link>
          </div>
          <p className="land-trust">
            <span className="land-faces" aria-hidden>
              <Identicon address={FROM} size={28} />
              <Identicon address={TO} size={28} />
              <Identicon address="0x0000000000000000000000000000000000000003" size={28} />
            </span>
            For builders, creators, and businesses on Aevum
          </p>
        </div>

        <div className="land-stage" aria-label="Example payment, not a live charge">
          <svg className="land-route" viewBox="0 0 760 420" aria-hidden>
            <path className="land-path" pathLength="1" d="M70 168 C 180 150, 210 210, 330 196 S 500 120, 620 150" />
          </svg>
          <article className="land-person land-from">
            <Identicon address={FROM} size={36} />
            <span>
              <strong>@larkstudio</strong>
              <small>Billed you</small>
            </span>
          </article>
          <article className="land-invoice">
            <header>
              <Wordmark href="/app" state="sending" />
              <span>Invoice</span>
            </header>
            <p>Invoice from @larkstudio</p>
            <p className="land-note">Design & product sprint</p>
            <p className="land-amount">
              500.00 <span>tUSD8</span>
            </p>
            <dl>
              <div><dt>Invoice ID</dt><dd>INV-7F3K9</dd></div>
              <div><dt>Network</dt><dd>Aevum (Testnet)</dd></div>
              <div><dt>Expires</dt><dd>In 7 days</dd></div>
            </dl>
            <Link href="/sign-in" className="btn btn-primary land-pay">
              Pay 500.00 tUSD8 <ArrowRight aria-hidden className="h-4 w-4" />
            </Link>
          </article>
          <article className="land-fee">
            <p>Fee estimate</p>
            <dl>
              <div><dt>Network fee</dt><dd>0.0032 tUSD8</dd></div>
              <div><dt>Settlement</dt><dd>&lt; 2s</dd></div>
              <div><dt>Total (est.)</dt><dd>500.0032 tUSD8</dd></div>
            </dl>
          </article>
          <article className="land-success">
            <span className="land-check" aria-hidden>
              <BadgeCheck />
            </span>
            <p>Payment successful</p>
            <strong>500.00 tUSD8</strong>
            <small>Settled on Aevum</small>
          </article>
          <article className="land-person land-to">
            <Identicon address={TO} size={36} />
            <span>
              <strong>@alex_dev</strong>
              <small>Paid from wallet</small>
            </span>
          </article>
          <p className="land-example">Example invoice. These names are not real users, and this button does not charge anyone.</p>
        </div>
      </section>

      <PaymentStory />

      <section className="land-section" aria-labelledby="steps-title">
        <div>
          <p className="land-kicker">How it works</p>
          <h2 id="steps-title">From invoice to settlement in 3 steps.</h2>
          <p className="land-lede">A simple, wallet-native flow for anyone to request and receive payments on-chain.</p>
        </div>
        <ol className="land-steps">
          <li>
            <span>1</span>
            <h3>Claim @name</h3>
            <p>Reserve your unique handle (e.g. @yourbrand) to receive payments.</p>
            <em>@yourbrand</em>
          </li>
          <li>
            <span>2</span>
            <h3>Send invoice</h3>
            <p>Create a private, payer-bound invoice with amount, details, and expiry.</p>
            <em>1,200.00 tUSD8</em>
          </li>
          <li>
            <span>3</span>
            <h3>Get paid on chain</h3>
            <p>The payer approves in their wallet, and funds settle on Aevum.</p>
            <em className="is-done">Settled</em>
          </li>
        </ol>
      </section>

      <section className="land-section" aria-labelledby="need-title">
        <div>
          <p className="land-kicker">How it works</p>
          <h2 id="need-title">Everything you need for on-chain billing.</h2>
          <p className="land-lede">A modern payments layer for people, teams, and autonomous agents.</p>
        </div>
        <ul className="land-grid">
          {[
            [Lock, "Private billing", "Invoices are visible only to the intended payer, keeping your business details confidential."],
            [FileText, "Send inbound invoices", "Each invoice is linked to a specific wallet, reducing errors and preventing misuse."],
            [Zap, "Live fee estimate", "See network fees and total cost in real time before the payer confirms."],
            [RefreshCw, "Resumable payments", "If a payment is interrupted, it can be safely resumed — no lost progress."],
            [Receipt, "Receipts", "On-chain, verifiable payment receipts with a permanent record."],
            [Sparkles, "Programmable settlement", "Integrate invoicing and payments into your apps, agents, and business workflows."],
          ].map(([Icon, title, body]) => {
            const Mark = Icon as typeof Wallet;
            return (
              <li key={title as string}>
                <Mark aria-hidden className="h-4 w-4" />
                <h3>{title as string}</h3>
                <p>{body as string}</p>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="land-section" aria-labelledby="suite-title">
        <div>
          <p className="land-kicker">Two products, one platform</p>
          <h2 id="suite-title">Meet the SETTLARK suite.</h2>
          <p className="land-lede">Simple payments for everyday use. Programmable commerce for what is next.</p>
        </div>
        <div className="land-suite">
          <article>
            <header>
              <Wordmark href="/app" />
              <span>For people & businesses</span>
            </header>
            <h3>The simplest way to bill and get paid on-chain.</h3>
            <ul>
              <li>Claim your @name</li>
              <li>Send & receive invoices</li>
              <li>Pay with tUSD8 (Aevum)</li>
              <li>Get on-chain receipts</li>
            </ul>
            <Link href="/app" className="btn btn-primary btn-small">Open SETTLARK Pay</Link>
          </article>
          <article>
            <header>
              <strong>SETTLARK Studio</strong>
              <span>For builders & agents</span>
            </header>
            <h3>Programmable commerce for the on-chain economy.</h3>
            <ul>
              <li>APIs & SDKs for invoicing and payments</li>
              <li>Compose custom payment flows</li>
              <li>Agent-ready automation and workflows</li>
              <li>Settle on Aevum with tUSD8</li>
            </ul>
            <Link href="/developers" className="btn btn-ghost btn-small">Open Studio docs</Link>
          </article>
        </div>
      </section>

      <section className="land-section" aria-labelledby="pl-teaser-h">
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
        <CryptoCardTeaser />
      </section>

      <footer className="land-footer">
        <div>
          <Wordmark />
          <p>Wallet-first payments and programmable commerce on Aevum.</p>
        </div>
        <nav aria-label="Footer">
          <div>
            <p>Product</p>
            <Link href="/app">SETTLARK Pay</Link>
            <Link href="/developers">SETTLARK Studio</Link>
            <Link href="/pay-later">Pay later</Link>
            <Link href="/crypto-card">Crypto card</Link>
          </div>
          <div>
            <p>Resources</p>
            <Link href="/developers">Docs</Link>
            <Link href="/developers">API reference</Link>
            <Link href="/how-it-works">Guides</Link>
          </div>
          <div>
            <p>Company</p>
            <Link href="/security">Security</Link>
            <Link href="/faq">FAQ</Link>
            <Link href="/pricing">Pricing</Link>
          </div>
        </nav>
        <p className="land-pill">Aevum Testnet · tUSD8 · Live now</p>
      </footer>
    </div>
  );
}

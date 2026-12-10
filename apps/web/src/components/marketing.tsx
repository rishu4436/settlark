import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { LandFooter, LandHeader } from "./land-chrome";
import { SettlarkMark } from "./settlark-mark";

/**
 * Shared shell for the marketing subpages. It reuses the landing page's own header, footer and `.land` theme, so every
 * public page looks and navigates the same. The only entry point is the "Open app" button.
 */
export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <div className="land">
      <LandHeader />
      <main id="content">{children}</main>
      <LandFooter />
    </div>
  );
}

export function PageHero({ kicker, title, lede, aside, children }: { kicker: string; title: ReactNode; lede: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section className={`land-hero mk-hero${aside ? "" : " mk-hero-solo"}`} aria-labelledby="mk-title">
      <div className="land-copy">
        <p className="land-kicker">{kicker}</p>
        <h1 id="mk-title">{title}</h1>
        <p className="land-lede">{lede}</p>
        {children}
      </div>
      {aside ? <div className="mk-aside">{aside}</div> : null}
    </section>
  );
}

export function Section({ id, kicker, title, lede, children, wide = false }: { id: string; kicker?: string; title: string; lede?: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={`land-section mk-section${wide ? " mk-wide" : ""}`} aria-labelledby={`${id}-title`}>
      <div>
        {kicker ? <p className="land-kicker">{kicker}</p> : null}
        <h2 id={`${id}-title`}>{title}</h2>
        {lede ? <p className="land-lede">{lede}</p> : null}
      </div>
      <div className="mk-body">{children}</div>
    </section>
  );
}

/** A white fact card, the same look as the landing page's fee and invoice cards. */
export function FactCard({ title, rows, note }: { title: string; rows: readonly (readonly [string, string])[]; note?: string }) {
  return (
    <article className="mk-fact">
      <header>
        <SettlarkMark size={30} state="idle" />
        <strong>{title}</strong>
      </header>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {note ? <p className="mk-note">{note}</p> : null}
    </article>
  );
}

export function Cards({ items, columns = 2 }: { items: readonly { icon?: ReactNode; title: string; body: string; tag?: string }[]; columns?: 1 | 2 | 3 }) {
  return (
    <ul className={`mk-cards mk-cols-${columns}`}>
      {items.map((item) => (
        <li key={item.title}>
          {item.icon ? <span className="mk-icon" aria-hidden>{item.icon}</span> : null}
          <h3>{item.title}</h3>
          <p>{item.body}</p>
          {item.tag ? <em>{item.tag}</em> : null}
        </li>
      ))}
    </ul>
  );
}

export function Steps({ items }: { items: readonly { title: string; body: string }[] }) {
  return (
    <ol className="mk-steps">
      {items.map((item, index) => (
        <li key={item.title}>
          <span aria-hidden>{index + 1}</span>
          <div>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Code({ children, label }: { children: string; label?: string }) {
  return (
    <pre className="mk-code" aria-label={label} tabIndex={0}>
      <code>{children}</code>
    </pre>
  );
}

/** Closing band in the landing page's obsidian/forest style. The single call to action is "Open app". */
export function OpenAppBand({ title = "Money without boundaries.", body = "Bill anyone by @name. Get paid to your wallet." }: { title?: string; body?: string }) {
  return (
    <section className="land-section mk-band-wrap" aria-label="Open the app">
      <div className="mk-band">
        <SettlarkMark size={56} state="receiving" />
        <span className="mk-band-copy">
          <strong>{title}</strong>
          <span>{body}</span>
        </span>
        <Link href="/app" className="btn btn-primary">
          Open app <ArrowRight aria-hidden className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu, X } from "lucide-react";
import { Wordmark } from "./logo";
import { ThemeToggle } from "./theme-toggle";

const LINKS = [
  ["/how-it-works", "How it works"],
  ["/use-cases", "Use cases"],
  ["/security", "Security"],
  ["/pricing", "Pricing"],
  ["/developers", "Developers"],
  ["/rewards-program", "Rewards"],
  ["/faq", "FAQ"],
] as const;

export function SiteFrame({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-page items-center justify-between gap-2 px-4 py-4 sm:gap-4">
          <div>
            <Wordmark />
            <p className="mt-1 hidden text-xs text-muted sm:block">Bill anyone by @name.</p>
          </div>
          <nav aria-label="Primary" className="hidden items-center gap-4 lg:flex">
            {LINKS.map(([href, label]) => (
              <Link key={href} href={href} className="text-sm text-muted no-underline hover:text-ink">
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex">
              <ThemeToggle />
            </span>
            <Link href="/sign-in" className="btn btn-ghost btn-small hidden sm:inline-flex">
              Sign in
            </Link>
            <Link href="/app" className="btn btn-primary btn-small">
              Open app
            </Link>
            <button type="button" className="btn btn-ghost btn-small lg:hidden" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen((value) => !value)}>
              {open ? <X aria-hidden className="h-4 w-4" /> : <Menu aria-hidden className="h-4 w-4" />}
              <span className="sr-only sm:not-sr-only">Menu</span>
            </button>
          </div>
        </div>
        {open ? (
          <nav id="mobile-nav" aria-label="Mobile" className="grid gap-2 border-t border-line px-4 py-3 lg:hidden">
            {LINKS.map(([href, label]) => (
              <Link key={href} href={href} className="rounded-xl px-2 py-2 text-ink no-underline" onClick={() => setOpen(false)}>
                {label}
              </Link>
            ))}
          </nav>
        ) : null}
      </header>
      <main id="content">{children}</main>
      <footer className="mt-16 border-t border-line">
        <div className="mx-auto grid max-w-page gap-6 px-4 py-10 sm:grid-cols-2">
          <div>
            <Wordmark />
            <p className="mt-3 max-w-sm text-sm text-muted">Bill anyone by @name. Aevum testnet settlement. No custody of checkout funds.</p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap content-start gap-x-4 gap-y-2 text-sm">
            {LINKS.map(([href, label]) => (
              <Link key={href} href={href} className="text-muted no-underline hover:text-ink">
                {label}
              </Link>
            ))}
            <Link href="/sign-in" className="text-muted no-underline hover:text-ink">
              Sign in
            </Link>
          </nav>
        </div>
      </footer>
    </>
  );
}

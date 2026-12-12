"use client";

import Link from "next/link";
import { useState, type ReactElement } from "react";
import { Menu } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { ACCOUNT, BOTTOM, GROUPS, sectionLabel } from "@/lib/nav";
import { AdminSection } from "./account";
import { AgentsSection, IntelligenceSection, RouterSection } from "./automation";
import { CheckoutSection, ClaimsSection, InvoicesSection, StoreSection } from "./commerce";
import { Overview, PayrollSection, SecuritySection, TransactionsSection, WalletSection } from "./finance";
import { ConnectionsSection, DevelopersSection, InviteSection, LeaderboardsSection, NotificationsSection, PartnersSection, RewardsSection, SettingsSection } from "./account";
import { WorkflowsSection } from "@/components/workflow-studio";
import { MerchantStoreSection } from "./merchant-store";

const PAGES: Record<string, () => ReactElement> = {
  overview: Overview,
  wallet: WalletSection,
  transactions: TransactionsSection,
  invoices: InvoicesSection,
  checkout: CheckoutSection,
  "merchant-store": MerchantStoreSection,
  storefront: StoreSection,
  claims: ClaimsSection,
  payroll: PayrollSection,
  agents: AgentsSection,
  workflows: WorkflowsSection,
  router: RouterSection,
  intelligence: IntelligenceSection,
  security: SecuritySection,
  rewards: RewardsSection,
  invite: InviteSection,
  leaderboards: LeaderboardsSection,
  partners: PartnersSection,
  developers: DevelopersSection,
  connections: ConnectionsSection,
  settings: SettingsSection,
  notifications: NotificationsSection,
  admin: AdminSection,
};

function Item({ id, label, current, onPick }: { id: string; label: string; current: string; onPick?: () => void }) {
  const href = id === "overview" ? "/studio" : `/studio/${id}`;
  const active = current === id;
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={`rounded-xl px-3 py-2 text-sm no-underline ${active ? "bg-ink text-[var(--bg)]" : "text-ink"}`} onClick={onPick}>
      {label}
    </Link>
  );
}

export function Workspace({ section }: { section: string }) {
  const [more, setMore] = useState(false);
  const Page = PAGES[section] ?? Overview;
  return (
    <div className="min-h-[calc(100vh-2.5rem)] lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="hidden border-r border-line px-3 py-4 lg:block">
        <Wordmark href="/studio" />
        <nav aria-label="Workspace" className="mt-6 grid gap-5">
          {GROUPS.map((group) => (
            <div key={group.label}>
              <p className="px-3 text-xs uppercase tracking-[0.14em] text-muted">{group.label}</p>
              <div className="mt-1 grid">
                {group.items.map(([id, label]) => (
                  <Item key={id} id={id} label={label} current={section} />
                ))}
              </div>
            </div>
          ))}
          <div className="grid">
            {ACCOUNT.map(([id, label]) => (
              <Item key={id} id={id} label={label} current={section} />
            ))}
          </div>
        </nav>
      </aside>
      <div className="pb-24 lg:pb-8">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="lg:hidden">
            <Wordmark href="/studio" />
          </div>
          <h1 className="font-display text-2xl">{sectionLabel(section)}</h1>
          <ThemeToggle />
        </header>
        <div id="content" className="px-4 py-6">
          <Page />
        </div>
      </div>
      <nav aria-label="Mobile" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-paper px-1 py-2 lg:hidden">
        {BOTTOM.map(([id, label]) => (
          <Item key={id} id={id} label={label} current={section} />
        ))}
        <button type="button" className="rounded-xl px-2 py-2 text-sm" aria-expanded={more} aria-controls="more-sheet" onClick={() => setMore(true)}>
          <Menu aria-hidden className="mx-auto h-4 w-4" />
          More
        </button>
      </nav>
      {more ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" className="absolute inset-0 bg-ink/40" aria-label="Close menu" onClick={() => setMore(false)} />
          <div
            id="more-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="More sections"
            className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-auto rounded-t-3xl bg-paper p-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-medium">More</p>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setMore(false)}>
                Close
              </button>
            </div>
            {GROUPS.map((group) => (
              <div key={group.label} className="mb-4">
                <p className="text-xs uppercase tracking-[0.14em] text-muted">{group.label}</p>
                <div className="mt-1 grid">
                  {group.items.map(([id, label]) => (
                    <Item key={id} id={id} label={label} current={section} onPick={() => setMore(false)} />
                  ))}
                </div>
              </div>
            ))}
            <div className="grid">
              {ACCOUNT.map(([id, label]) => (
                <Item key={id} id={id} label={label} current={section} onPick={() => setMore(false)} />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

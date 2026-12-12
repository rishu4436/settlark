"use client";

import Link from "next/link";
import type { ReactElement } from "react";
import { Activity, ArrowLeft, Building2, GitBranch, House, LayoutGrid, Link2, Settings, Store } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { ErrorState, LoadingBlock } from "@/components/ui";
import { errorText } from "@/lib/http";
import { STUDIO_PRIMARY, STUDIO_SECTIONS, studioHref, type StudioSection } from "@/lib/nav";
import { useMe } from "@/lib/queries";
import { AdminSection, ConnectionsSection, DevelopersSection, InviteSection, LeaderboardsSection, NotificationsSection, PartnersSection, RewardsSection, SettingsSection } from "./account";
import { AgentsSection, IntelligenceSection, RouterSection } from "./automation";
import { CheckoutSection, ClaimsSection, InvoicesSection, StoreSection } from "./commerce";
import { PayrollSection, SecuritySection, TransactionsSection, WalletSection } from "./finance";
import { WorkflowsSection } from "@/components/workflow-studio";
import { MerchantStoreSection } from "./merchant-store";
import { StudioHome, StudioSignIn } from "./studio-home";
import { StudioTools } from "./studio-tools";

const PAGES: Record<Exclude<StudioSection, "overview" | "tools">, () => ReactElement> = {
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

const NAV_ICONS = {
  overview: House, "merchant-store": Store, checkout: Link2, workflows: GitBranch, transactions: Activity, tools: LayoutGrid, settings: Settings,
};

const MOBILE_NAV = [
  { id: "overview", label: "Home" },
  { id: "merchant-store", label: "Store" },
  { id: "checkout", label: "Checkout" },
  { id: "workflows", label: "Workflows" },
  { id: "tools", label: "Tools" },
] as const;

type NavSection = keyof typeof NAV_ICONS;

function StudioLink({ id, current, mobileLabel }: { id: NavSection; current: StudioSection; mobileLabel?: string }) {
  const Icon = NAV_ICONS[id];
  const currentPage = id === current;
  const inDirectory = id === "tools" && (mobileLabel
    ? !MOBILE_NAV.some((section) => section.id === current)
    : current !== "settings" && !STUDIO_PRIMARY.some((section) => section === current));
  return (
    <Link href={studioHref(id)}
      className={mobileLabel ? "studio-mobile-link" : "nav-link studio-nav-link"}
      aria-current={currentPage ? "page" : undefined} data-active={currentPage || inDirectory ? "true" : undefined}>
      <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />
      <span className={mobileLabel ? undefined : "truncate"}>{mobileLabel ?? STUDIO_SECTIONS[id].label}</span>
    </Link>
  );
}

function StudioContent({ section }: { section: StudioSection }) {
  const me = useMe();
  if (section === "tools") return <StudioTools />;
  if (me.isLoading) return <LoadingBlock label="Opening Studio" />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <StudioSignIn section={section} />;
  if (section === "overview") return <StudioHome orgId={me.data.organization?.id} />;
  const Page = PAGES[section];
  return <Page />;
}

export function Workspace({ section }: { section: StudioSection }) {
  const me = useMe();
  const title = STUDIO_SECTIONS[section];
  const org = me.data?.organization?.name;
  return (
    <div className="studio-shell">
      <aside className="studio-sidebar">
        <Wordmark href="/studio" />
        <div className="studio-sidebar-context">
          <Building2 aria-hidden className="h-[19px] w-[19px] shrink-0 text-emerald" />
          <div className="min-w-0">
            <p className="text-xs text-muted">Studio workspace</p>
            <p className="mt-0.5 truncate text-sm font-semibold">{org || "Your workspace"}</p>
          </div>
        </div>
        <nav aria-label="Studio" className="grid gap-1">
          {STUDIO_PRIMARY.map((id) => <StudioLink key={id} id={id} current={section} />)}
        </nav>
        <nav aria-label="Studio tools and settings" className="grid gap-1 border-t border-line pt-3">
          <StudioLink id="tools" current={section} />
          <StudioLink id="settings" current={section} />
        </nav>
        <div className="mt-auto grid justify-items-stretch gap-2 border-t border-line pt-3">
          <Link href="/app" className="nav-link"><ArrowLeft aria-hidden size={17} /> Back to app</Link>
          <div className="px-2"><ThemeToggle /></div>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="studio-mobile-header">
          <Wordmark href="/studio" />
          <div className="flex items-center gap-2">
            <Link href="/app" className="btn btn-ghost btn-small !px-3" aria-label="Back to app"><ArrowLeft aria-hidden size={16} /></Link>
            <ThemeToggle />
          </div>
        </header>
        <main id="content" className="studio-main">
          <header className="mb-6 lg:mb-8">
            <Link href="/studio" className="studio-context-link">Studio</Link>
            <h1 className="mt-1 font-display text-4xl sm:text-5xl">{title.label}</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted sm:text-base">{title.detail}</p>
          </header>
          <StudioContent section={section} />
        </main>
      </div>

      <nav aria-label="Studio mobile" className="studio-mobile-nav">
        {MOBILE_NAV.map(({ id, label }) => <StudioLink key={id} id={id} mobileLabel={label} current={section} />)}
      </nav>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Clock, CreditCard, FileText, Gift, House, Link2, LogOut, Plus, Settings, ShieldCheck, Users, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { useDisconnect } from "wagmi";
import { Wordmark } from "./logo";
import { ComingSoonBadge } from "./pay-later";
import { Loader } from "./settlark-mark";
import { ThemeToggle } from "./theme-toggle";
import { Identicon } from "./identity";
import { PointsChip } from "./rewards-page";
import { api } from "@/lib/http";
import { useMe } from "@/lib/queries";
import { shortAddr, useProfile } from "@/lib/wallet-api";

export const APP_NAV = [
  { href: "/app", label: "Home", icon: House },
  { href: "/app/invoices", label: "Invoices", icon: FileText },
  { href: "/app/activity", label: "Activity", icon: Activity },
  { href: "/app/links", label: "Pay links", icon: Link2 },
  { href: "/app/pay-later", label: "Pay later", icon: Clock, soon: true },
  { href: "/app/crypto-card", label: "Crypto card", icon: CreditCard, soon: true },
  { href: "/app/agent-pay", label: "Agent Pay", icon: ShieldCheck },
  { href: "/app/people", label: "People", icon: Users },
  { href: "/app/rewards", label: "Rewards", icon: Gift },
  { href: "/app/settings", label: "Settings", icon: Settings },
] as const;

function isActive(pathname: string, href: string) {
  return href === "/app" ? pathname === "/app" : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/app";
  const router = useRouter();
  const queryClient = useQueryClient();
  const { disconnect } = useDisconnect();
  const me = useMe();
  const signedIn = Boolean(me.data?.user);
  const profile = useProfile(signedIn);
  const address = profile.data?.address ?? me.data?.wallets?.[0]?.address ?? null;

  async function signOut() {
    await api("/api/v1/auth/signout", { method: "POST" }).catch(() => null);
    disconnect();
    queryClient.clear();
    router.push("/sign-in");
  }

  if (me.isLoading) {
    return (
      <div className="grid min-h-[70vh] place-content-center">
        <Loader variant="page" label="Loading your desk" />
      </div>
    );
  }

  if (!signedIn) {
    return (
      <main id="content" className="mx-auto grid min-h-[70vh] max-w-md place-content-center gap-5 px-4 text-center">
        <Wordmark />
        <h1 className="font-display text-4xl">Your wallet is your account</h1>
        <p className="text-muted">Connect a wallet and sign one message to open your desk. No email, no password, no codes.</p>
        <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className="btn btn-primary">
          Connect wallet
        </Link>
      </main>
    );
  }

  return (
    <div className="min-h-[calc(100vh-2.5rem)] lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="hidden flex-col gap-6 border-r border-line bg-raised px-4 py-5 lg:flex">
        <Wordmark href="/app" />
        <Link href="/app/settings" className="card flex items-center gap-3 p-3 no-underline text-ink">
          {address ? <Identicon address={address} size={40} /> : <span className="skeleton h-10 w-10" />}
          <span className="min-w-0">
            <span className="block truncate font-semibold">{profile.data?.handle ? `@${profile.data.handle}` : "Claim your @name"}</span>
            <span className="block truncate font-mono text-xs text-muted">{shortAddr(address)}</span>
          </span>
        </Link>
        <div className="grid gap-2">
          <Link href="/app/invoices/new" className="btn btn-primary w-full">
            <Plus aria-hidden className="h-4 w-4" /> New invoice
          </Link>
        </div>
        <nav aria-label="App" className="grid gap-1">
          {APP_NAV.map(({ href, label, icon: Icon, ...rest }) => (
            <Link key={href} href={href} className="nav-link" aria-current={isActive(pathname, href) ? "page" : undefined}>
              <Icon aria-hidden className="h-[18px] w-[18px]" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {"soon" in rest && rest.soon ? <ComingSoonBadge /> : null}
            </Link>
          ))}
        </nav>
        <div className="mt-auto grid gap-2 border-t border-line pt-4 text-sm">
          <Link href="/studio" className="nav-link">
            <Wrench aria-hidden className="h-4 w-4" /> Advanced tools
          </Link>
          <div className="flex items-center justify-between gap-2">
            <ThemeToggle />
            <button type="button" className="btn btn-ghost btn-small" onClick={() => void signOut()}>
              <LogOut aria-hidden className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="min-w-0 pb-28 lg:pb-10">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 lg:hidden">
          <Wordmark href="/app" />
          <div className="flex items-center gap-2">
            <PointsChip />
            <Link href="/app/settings" aria-label="Account settings" className="flex items-center gap-2 text-sm no-underline text-ink">
              <span className="hidden max-w-[7rem] truncate min-[420px]:inline">{profile.data?.handle ? `@${profile.data.handle}` : shortAddr(address)}</span>
              {address ? <Identicon address={address} size={30} /> : null}
            </Link>
          </div>
        </header>
        <div className="hidden items-center justify-end gap-3 border-b border-line px-6 py-2 lg:flex">
          <PointsChip />
        </div>
        <main id="content" className="mx-auto w-full max-w-page px-4 py-6 sm:px-6 lg:py-8">
          {children}
        </main>
      </div>

      <nav aria-label="App (mobile)" className="fixed inset-x-0 bottom-0 z-40 flex overflow-x-auto border-t border-line bg-raised px-1 pb-[env(safe-area-inset-bottom)] lg:hidden">
        {APP_NAV.filter((item) => item.href !== "/app/settings").map(({ href, label, icon: Icon, ...rest }) => (
          <Link key={href} href={href} aria-current={isActive(pathname, href) ? "page" : undefined} className={`flex min-h-[3.6rem] min-w-[4.6rem] shrink-0 flex-col items-center justify-center gap-0.5 text-[0.7rem] no-underline ${isActive(pathname, href) ? "text-emerald" : "text-muted"}`}>
            <Icon aria-hidden className="h-5 w-5" />
            {label}
            {"soon" in rest && rest.soon ? <span className="text-[0.58rem] font-semibold uppercase tracking-wide text-emerald">Soon</span> : null}
          </Link>
        ))}
      </nav>
      {pathname.startsWith("/app/invoices/new") ? null : (
      <Link href="/app/invoices/new" aria-label="New invoice" className="btn btn-primary fixed bottom-[4.6rem] right-4 z-40 h-14 w-14 rounded-full p-0 shadow-lg lg:hidden">
        <Plus aria-hidden className="h-6 w-6" />
      </Link>
      )}
    </div>
  );
}

export function PageHead({ title, sub, actions, soon }: { title: string; sub?: string; actions?: ReactNode; soon?: boolean }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-display text-3xl sm:text-4xl">{title}</h1>
          {soon ? <ComingSoonBadge className="pl-badge-lg" /> : null}
        </div>
        {sub ? <p className="mt-1 max-w-2xl text-sm text-muted">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

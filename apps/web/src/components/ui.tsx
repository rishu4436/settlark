"use client";

import { Check, Copy } from "lucide-react";
import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { errorText } from "@/lib/http";
import { formatTokenAmount } from "@/lib/money";
import { Loader, SettlarkMark, type MarkState } from "./settlark-mark";
export { Loader };

export function Button({
  variant = "primary",
  small = false,
  className = "",
  type = "button",
  loading = false,
  loadingState = "loading",
  loadingLabel = "Working",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger";
  small?: boolean;
  /** Show the animated brand mark inside the button (and mark it busy). */
  loading?: boolean;
  loadingState?: "loading" | "sending" | "receiving";
  loadingLabel?: string;
}) {
  const tone = variant === "primary" ? "btn-primary" : variant === "danger" ? "btn-danger" : "btn-ghost";
  return (
    <button type={type} aria-busy={loading || undefined} className={`btn ${tone} ${small ? "btn-small" : ""} ${className}`} {...props}>
      {loading ? <Loader size={small ? 16 : 20} state={loadingState} label={loadingLabel} /> : null}
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium text-ink">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border border-danger/40 bg-card px-3 py-2 text-sm text-danger">
      {children}
    </p>
  );
}

export function LoadingBlock({ label = "Loading" }: { label?: string }) {
  return <Loader variant="page" label={label} />;
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-4 py-8">
      <h3 className="font-display text-2xl">{title}</h3>
      <p className="mt-2 max-w-xl text-sm text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-danger/40 bg-card px-4 py-5">
      <h3 className="font-display text-2xl">Something needs attention</h3>
      <p className="mt-2 text-sm text-danger">{message}</p>
      {onRetry ? (
        <Button variant="ghost" className="mt-4" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function QueryState({
  loading,
  error,
  onRetry,
  empty,
  isEmpty,
  children,
}: {
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  empty?: ReactNode;
  isEmpty?: boolean;
  children: ReactNode;
}) {
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState message={errorText(error)} onRetry={onRetry} />;
  if (isEmpty) return <>{empty}</>;
  return <>{children}</>;
}

const PHASES = [
  ["disconnected", "Disconnected"],
  ["wrong_chain", "Wrong chain"],
  ["awaiting_signature", "Awaiting signature"],
  ["submitted", "Submitted"],
  ["confirming", "Confirming"],
  ["confirmed", "Confirmed"],
  ["failed", "Failed"],
] as const;

export type WalletPhase = (typeof PHASES)[number][0] | "idle";

function phaseMark(phase: WalletPhase): MarkState {
  if (phase === "confirmed") return "success";
  if (phase === "awaiting_signature" || phase === "submitted" || phase === "confirming") return "sending";
  return "idle";
}

export function PhaseRail({ phase, detail }: { phase: WalletPhase; detail?: string }) {
  return (
    <div aria-live="polite" className="flex items-start gap-3" data-testid="phase-rail">
      <SettlarkMark size={36} state={phaseMark(phase)} className="mt-0.5" />
      <div className="min-w-0 flex-1">
      <ol className="flex flex-wrap gap-2">
        {PHASES.map(([id, label]) => {
          const active = phase === id;
          const confirmed = id === "confirmed" && active;
          return (
            <li key={id}>
              <span
                aria-current={active ? "step" : undefined}
                className={`inline-flex min-h-8 items-center rounded-full border px-2.5 text-xs ${
                  confirmed
                    ? "border-emerald bg-emerald text-on-emerald"
                    : active
                      ? "border-ink text-ink"
                      : "border-line text-muted"
                }`}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
      {detail ? <p className="mt-3 text-sm text-muted">{detail}</p> : null}
      </div>
    </div>
  );
}

export function Money({ base, symbol = "tUSD8" }: { base: string | bigint | null | undefined; symbol?: string }) {
  if (base == null || base === "") return <span>—</span>;
  try {
    const value = typeof base === "bigint" ? base : BigInt(base);
    return (
      <span className="num" title={`${value.toString()} base units`}>
        {formatTokenAmount(value)} {symbol}
      </span>
    );
  } catch {
    return <span>{String(base)}</span>;
  }
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      small
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      {copied ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

export function TxLink({ hash, chainId }: { hash: string | null | undefined; chainId?: number }) {
  if (!hash) return <span>—</span>;
  const href = chainId === 44005 ? `https://explorer-test.qday.info/tx/${hash}` : null;
  return href ? (
    <a className="break-all text-teal underline-offset-2 hover:underline" href={href} target="_blank" rel="noreferrer">
      {hash}
    </a>
  ) : (
    <span className="break-all">{hash}</span>
  );
}

export function SandboxBadge() {
  return <span className="inline-flex items-center rounded-full border border-teal px-2 py-0.5 text-xs text-teal">Sandbox</span>;
}

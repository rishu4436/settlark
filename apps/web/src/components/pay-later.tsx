import Link from "next/link";
import { Clock } from "lucide-react";

/**
 * "Pay later" is a coming-soon preview only. It is a plain link to /pay-later:
 * no wallet call, no signature, no transaction. Invoice tokens are base64url.
 */
const TOKEN_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function validInvoiceToken(value: unknown): string | null {
  return typeof value === "string" && TOKEN_RE.test(value) ? value : null;
}

export function payLaterHref(invoiceToken?: string | null): string {
  const token = validInvoiceToken(invoiceToken);
  return token ? `/pay-later?invoice=${encodeURIComponent(token)}` : "/pay-later";
}

export function backHref(invoiceToken?: string | null): { href: string; label: string } {
  const token = validInvoiceToken(invoiceToken);
  return token ? { href: `/invoice/${encodeURIComponent(token)}`, label: "Back to invoice" } : { href: "/", label: "Back to SETTLARK" };
}

export function ComingSoonBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`pl-badge ${className}`.trim()} data-testid="coming-soon-badge">
      <Clock aria-hidden className="h-3 w-3" /> Coming soon
    </span>
  );
}

/** Secondary option under the Pay button on the payer card. */
export function PayLaterOption({ invoiceToken }: { invoiceToken?: string | null }) {
  return (
    <div className="grid gap-1.5" data-testid="pay-later-option">
      <Link href={payLaterHref(invoiceToken)} className="btn btn-ghost min-h-[3rem] w-full" data-testid="pay-later-link" aria-describedby="pay-later-hint">
        Pay later <ComingSoonBadge />
      </Link>
      <p id="pay-later-hint" className="text-center text-xs text-muted">
        Pay up to $500 later, without spending or selling your stocks or crypto.
      </p>
    </div>
  );
}

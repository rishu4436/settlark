import { shortAddr, type Who } from "@/lib/wallet-api";

function hashBytes(seed: string): number[] {
  // FNV-1a over the lowercase address, expanded to 32 pseudo-random bytes (display only, not security).
  const out: number[] = [];
  let h = 0x811c9dc5;
  const text = seed.toLowerCase();
  for (let round = 0; out.length < 32; round += 1) {
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i) + round;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out.push(h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff, (h >>> 24) & 0xff);
  }
  return out;
}

/** A 5×5 mirrored "stamp" identicon derived from the wallet address. */
export function Identicon({ address, size = 32, className = "" }: { address: string; size?: number; className?: string }) {
  const bytes = hashBytes(address || "0x0");
  const hue = Math.round((bytes[0]! / 255) * 360);
  const fg = `hsl(${hue} 52% 38%)`;
  const bg = `hsl(${(hue + 35) % 360} 45% 90%)`;
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 3; x += 1) {
      if (bytes[1 + y * 3 + x]! % 2 === 0) {
        cells.push({ x, y });
        if (x < 2) cells.push({ x: 4 - x, y });
      }
    }
  }
  return (
    <svg width={size} height={size} viewBox="0 0 7 7" className={`shrink-0 rounded-lg ${className}`} aria-hidden="true">
      <rect width="7" height="7" fill={bg} />
      {cells.map((c) => (
        <rect key={`${c.x}-${c.y}`} x={c.x + 1} y={c.y + 1} width="1" height="1" fill={fg} />
      ))}
    </svg>
  );
}

export function WhoTag({ who, size = 28, showAddress = false }: { who: Who | null; size?: number; showAddress?: boolean }) {
  if (!who) {
    return <span className="text-sm text-muted">Anyone with the link</span>;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Identicon address={who.address} size={size} />
      <span className="min-w-0">
        <span className="block truncate font-medium" title={who.address}>
          {who.handle ? `@${who.handle}` : shortAddr(who.address)}
        </span>
        {showAddress && who.handle ? <span className="block truncate text-xs text-muted">{shortAddr(who.address)}</span> : null}
      </span>
    </span>
  );
}

export function StatusChip({ status }: { status: string }) {
  const labels: Record<string, string> = {
    sent: "Sent",
    paid: "Paid",
    overdue: "Overdue",
    cancelled: "Cancelled",
    draft: "Not sent",
    sending: "Sending…",
    pending: "Payment pending",
    cancelling: "Cancelling…",
  };
  const tone = status === "sending" || status === "pending" || status === "cancelling" ? "sent" : status;
  return <span className={`chip chip-${tone}`}>{labels[status] ?? status}</span>;
}

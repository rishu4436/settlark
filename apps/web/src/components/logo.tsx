import Link from "next/link";
import { SettlarkMark, type MarkState } from "./settlark-mark";

/** App logo mark (arrow-S tile). Kept under its old name so existing imports keep working. */
export function LogoMark({ className = "", size = 32, state = "idle" }: { className?: string; size?: number; state?: MarkState }) {
  return <SettlarkMark size={size} state={state} className={className} />;
}

export function Wordmark({ href = "/", state = "idle" }: { href?: string; state?: MarkState }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 text-ink no-underline" aria-label="SETTLARK home">
      <SettlarkMark size={34} state={state} />
      <span className="font-brand text-[1.05rem] font-bold tracking-[0.14em]">SETTLARK</span>
    </Link>
  );
}

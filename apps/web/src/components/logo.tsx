import Link from "next/link";

export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M5.5 22.5c5.4-.9 8.6-6.2 10.7-15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M6.5 25c6.6-3.8 11.4-5.6 19-9.2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M8.5 27c5.6-3 9.4-7.6 15.2-15.2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M16.9 14.2 19.6 16.9 16.9 19.6 14.2 16.9Z" fill="currentColor" />
    </svg>
  );
}

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 text-ink no-underline">
      <LogoMark />
      <span className="font-display text-[1.15rem] tracking-[0.16em]">SETTLARK</span>
    </Link>
  );
}

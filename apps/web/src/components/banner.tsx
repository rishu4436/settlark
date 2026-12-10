import Link from "next/link";

export function TestnetBanner() {
  return (
    <p className="land-banner">
      <span className="land-live" aria-hidden />
      Aevum Testnet is live · Pay with tUSD8, a test asset with no cash value.
      <Link href="/how-it-works">Learn more</Link>
    </p>
  );
}

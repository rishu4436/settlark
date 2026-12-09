"use client";

import { useEffect } from "react";

/** Route-level boundary: a render crash shows this instead of the framework's blank "Application error" screen. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("route error", error.message, error.digest ?? "");
  }, [error]);
  return (
    <main className="mx-auto max-w-xl px-4 py-20">
      <h1 className="font-display text-4xl">This screen hit a problem</h1>
      <p className="mt-3 text-muted">Nothing was sent or signed. Reload the page, or go back home. If it keeps happening, the testnet demo may be restarting.</p>
      <div className="mt-6 flex gap-3">
        <button type="button" className="btn btn-primary" onClick={() => reset()}>
          Try again
        </button>
        <a href="/" className="btn btn-ghost">
          Back home
        </a>
      </div>
    </main>
  );
}

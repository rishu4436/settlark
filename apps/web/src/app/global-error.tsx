"use client";

/** Last-resort boundary (root layout failed). Plain markup only: no providers, wallet or config access. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "4rem 1rem", background: "#f2eee6", color: "#1c1b18" }}>
        <main style={{ maxWidth: 520, margin: "0 auto" }}>
          <h1 style={{ fontSize: 32, fontWeight: 600 }}>SETTLARK hit a problem</h1>
          <p>Nothing was sent or signed. Reload the page, or try again.</p>
          <button type="button" onClick={() => reset()} style={{ padding: "0.6rem 1rem", borderRadius: 8, border: 0, background: "#0f6b52", color: "white" }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}

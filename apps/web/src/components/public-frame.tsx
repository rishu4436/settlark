import type { ReactNode } from "react";
import { Wordmark } from "./logo";
import { ThemeToggle } from "./theme-toggle";

export function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="mx-auto flex max-w-xl items-center justify-between px-4 py-5">
        <div>
          <Wordmark />
          <p className="mt-1 text-xs text-muted">Money without boundaries.</p>
        </div>
        <ThemeToggle />
      </header>
      <main id="content" className="mx-auto max-w-xl px-4 pb-16">
        {children}
      </main>
    </>
  );
}

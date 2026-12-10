"use client";

import { useEffect, useState } from "react";
import { SettlarkMark, type MarkState } from "./settlark-mark";

/** Landing-page demo: the mark alternates between sending and receiving. Static under reduced motion (CSS). */
export function MarkLoop({ size = 64 }: { size?: number }) {
  const [state, setState] = useState<MarkState>("sending");
  useEffect(() => {
    const id = window.setInterval(() => setState((s) => (s === "sending" ? "receiving" : "sending")), 3000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="inline-flex items-center gap-3" data-testid="mark-loop">
      <SettlarkMark size={size} state={state} iterations={2} />
      <span className="text-sm font-semibold text-muted" aria-hidden="true">{state === "sending" ? "Send" : "Receive"}</span>
    </span>
  );
}

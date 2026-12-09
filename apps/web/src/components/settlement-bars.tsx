"use client";

import { motion, useReducedMotion } from "motion/react";

const ROWS = [
  { label: "Provider cost", amount: "6.00", width: "6%" },
  { label: "Platform fee", amount: "1.00", width: "8%" },
  { label: "Merchant net", amount: "93.00", width: "93%" },
];

export function SettlementBars() {
  const reduce = useReducedMotion();
  return (
    <figure className="card p-5">
      <figcaption className="text-xs uppercase tracking-[0.14em] text-muted">Example allocation, not live volume.</figcaption>
      <p className="num mt-3 text-5xl leading-none">
        100.00 <span className="text-2xl text-muted">tUSD8</span>
      </p>
      <ul className="mt-6 grid gap-4">
        {ROWS.map((row) => (
          <li key={row.label}>
            <div className="mb-1 flex items-baseline justify-between text-sm">
              <span>{row.label}</span>
              <span className="num">{row.amount}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-line">
              <motion.div
                className="h-full rounded-full bg-ink"
                initial={reduce ? false : { width: 0 }}
                animate={{ width: row.width }}
                transition={reduce ? { duration: 0 } : { duration: 0.7, ease: "easeOut" }}
              />
            </div>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function ConfirmBar({ confirmed }: { confirmed: boolean }) {
  const reduce = useReducedMotion();
  return (
    <div className="h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
      <motion.div
        className="h-full rounded-full bg-emerald"
        initial={false}
        animate={{ width: confirmed ? "100%" : "0%" }}
        transition={reduce ? { duration: 0 } : { duration: 0.55, ease: "easeOut" }}
      />
    </div>
  );
}

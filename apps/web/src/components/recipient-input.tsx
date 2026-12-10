"use client";

import { useId, useMemo, useState } from "react";
import { Identicon } from "./identity";
import { shortAddr, useContacts, useResolve, type Resolved } from "@/lib/wallet-api";
import { Loader } from "./settlark-mark";

/**
 * One field that accepts @username or 0x address, resolves live, and suggests saved contacts and recent recipients.
 * Reports the resolved wallet (or null) through onResolved.
 */
export function RecipientInput({
  value,
  onChange,
  label = "Bill to",
  hint = "A SETTLARK @username or any 0x wallet address",
  signedIn = true,
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  hint?: string;
  signedIn?: boolean;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const contacts = useContacts(signedIn);
  const resolved = useResolve(value);

  const suggestions = useMemo(() => {
    const q = value.trim().replace(/^@/, "").toLowerCase();
    const pool = [
      ...(contacts.data?.contacts ?? []).map((c) => ({ address: c.address, handle: c.handle, label: c.label || "Saved" })),
      ...(contacts.data?.recent ?? []).map((r) => ({ address: r.address, handle: r.handle, label: "Recent" })),
    ];
    return pool
      .filter((s) => !q || s.handle?.includes(q) || s.address.toLowerCase().includes(q) || s.label.toLowerCase().includes(q))
      .slice(0, 6);
  }, [contacts.data, value]);

  function pick(index: number) {
    const s = suggestions[index];
    if (!s) return;
    onChange(s.handle ? `@${s.handle}` : s.address);
    setOpen(false);
  }

  const listId = `${id}-list`;
  const statusId = `${id}-status`;
  const showList = open && suggestions.length > 0;
  return (
    <div className="relative grid gap-1.5 text-sm">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        className="input"
        value={value}
        placeholder="@username or 0x…"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-describedby={statusId}
        aria-invalid={resolved.data?.kind === "invalid" || resolved.data?.kind === "unknown_username" ? true : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(event) => {
          if (!showList) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((a) => Math.min(a + 1, suggestions.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (event.key === "Enter") {
            event.preventDefault();
            pick(active);
          } else if (event.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {showList ? (
        <ul id={listId} role="listbox" className="card absolute left-0 right-0 top-[4.6rem] z-30 grid gap-0.5 p-1.5">
          {suggestions.map((s, index) => (
            <li
              key={s.address}
              role="option"
              aria-selected={index === active}
              className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 ${index === active ? "bg-raised" : ""}`}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(index);
              }}
            >
              <Identicon address={s.address} size={24} />
              <span className="font-medium">{s.handle ? `@${s.handle}` : shortAddr(s.address)}</span>
              <span className="ml-auto text-xs text-muted">{s.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div id={statusId} aria-live="polite" className="min-h-[2.25rem]">
        <ResolveStatus value={value} loading={resolved.isFetching && !resolved.data} data={resolved.data} hint={hint} />
      </div>
    </div>
  );
}

export function ResolveStatus({ value, loading, data, hint }: { value: string; loading: boolean; data: Resolved | undefined; hint: string }) {
  if (!value.trim()) return <span className="text-xs text-muted">{hint}</span>;
  if (loading || !data) return <Loader size={18} label="Looking up" showLabel />;
  if (data.kind === "invalid") return <span className="text-xs text-danger">{data.reason}</span>;
  if (data.kind === "unknown_username") return <span className="text-xs text-danger">No wallet has claimed @{data.handle} yet. Check the spelling or paste their 0x address.</span>;
  if (data.kind === "empty") return <span className="text-xs text-muted">{hint}</span>;
  return (
    <span className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-raised px-2 py-1 text-xs" data-testid="resolved-recipient">
      <Identicon address={data.address} size={22} />
      <span className="shrink-0 font-medium text-ink">{data.handle ? `@${data.handle}` : "No username yet"}</span>
      <span className="min-w-0 truncate font-mono text-muted" title={data.address}>
        {data.address}
      </span>
    </span>
  );
}

export function isResolvedWallet(data: Resolved | undefined): data is Extract<Resolved, { address: string }> {
  return data?.kind === "address" || data?.kind === "username";
}

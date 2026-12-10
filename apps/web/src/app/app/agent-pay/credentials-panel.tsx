"use client";

import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import type { Address } from "viem";
import { asAddress } from "@/lib/address";
import { api, errorText } from "@/lib/http";

const endpoint = "/api/v1/agent-pay/credentials";
type Credential = { id: string; owner: string; agent: string; expiresAt: string; revokedAt: string | null };
type Issued = Omit<Credential, "revokedAt"> & { token: string };

export function CredentialsPanel({ owner }: { owner: Address }) {
  const [draft, setDraft] = useState("");
  const [issued, setIssued] = useState<Issued | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const list = useQuery({ queryKey: ["agent-pay", "credentials", owner], queryFn: () => api<{ credentials: Credential[] }>(endpoint), staleTime: 0, retry: false });
  const rows = list.data?.credentials.filter((row) => row.owner.toLowerCase() === owner.toLowerCase()) ?? [];

  async function issue(event: FormEvent) {
    event.preventDefault();
    const address = asAddress(draft.trim());
    if (!address || inFlight.current || issued) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await api<Issued>(endpoint, { method: "POST", body: JSON.stringify({ agent: address, owner }) });
      if (result.owner.toLowerCase() !== owner.toLowerCase()) {
        // Never render a secret for a wallet other than the one selected in the owner vault.
        throw new Error("The signed-in session belongs to a different wallet. Sign in again with the connected owner wallet.");
      }
      setIssued(result);
      setDraft("");
      void list.refetch();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  async function remove(id: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await api(`${endpoint}/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (issued?.id === id) setIssued(null);
      void list.refetch();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return <section className="card grid gap-4 p-5" aria-label="Agent API credentials">
    <h2 className="font-display text-xl">Agent API credentials</h2>
    <p className="text-sm text-muted">A short-lived credential lets the matching agent use the preparation API. It does not sign payments or change on-chain limits. To stop direct payments, separately revoke the on-chain policy or freeze the vault.</p>
    <p className="text-sm text-muted">Hosted MCP (private bearer, never signs): <code className="break-all font-mono text-xs">https://settlark.vercel.app/api/mcp</code> · <a className="underline underline-offset-4" href="/developers/mcp">Setup</a></p>
    <a className="text-sm underline underline-offset-4" href="https://github.com/rishu4436/settlark/blob/main/examples/AGENT-PAY.md" target="_blank" rel="noreferrer">Agent script example ↗</a>
    <form onSubmit={issue} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <label className="grid min-w-0 gap-1 text-sm">Agent signing address
        <input className="input font-mono" maxLength={42} placeholder="0x…" autoComplete="off" spellCheck={false} required value={draft}
          onChange={(event) => setDraft(event.target.value)} />
      </label>
      <button className="btn btn-primary" type="submit" disabled={pending || Boolean(issued) || list.isError || list.isPending || !asAddress(draft.trim())}>Issue API credential</button>
    </form>
    {error ? <p role="alert" className="text-sm">{error}</p> : null}
    {issued ? <div className="grid gap-2 rounded-lg border border-line p-3">
      <p className="text-sm">Save this secret now. It will not be shown again.</p>
      <textarea aria-label="One-time API credential" className="input w-full break-all font-mono text-sm" rows={2} readOnly value={issued.token}
        autoComplete="off" spellCheck={false} onFocus={(event) => event.target.select()} />
      <button type="button" className="btn btn-ghost btn-small justify-self-start" onClick={() => setIssued(null)}>Hide credential</button>
    </div> : null}
    {list.isPending ? <p className="text-sm text-muted">Loading credentials…</p>
      : list.isError ? <p className="text-sm text-muted">Credentials are unavailable for this session.</p>
        : !rows.length ? <p className="text-sm text-muted">No credentials issued for this owner wallet.</p>
          : <ul className="grid gap-2">{rows.map((row) => {
            const state = row.revokedAt ? "Revoked" : Date.parse(row.expiresAt) <= Date.now() ? "Expired" : "Active";
            return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3">
              <div className="min-w-0"><p className="break-all font-mono text-xs">{row.agent}</p><p className="mt-1 text-xs text-muted">{state} · expires {new Date(row.expiresAt).toLocaleString()}</p></div>
              {state === "Active" ? <button type="button" className="btn btn-ghost btn-small" disabled={pending} onClick={() => void remove(row.id)}>Revoke credential</button> : null}
            </li>;
          })}</ul>}
  </section>;
}

"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount, useBalance, useChainId, useDisconnect, useReadContract } from "wagmi";
import { WalletPicker } from "@/components/wallet-picker";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { batchAbi, erc20Abi } from "@settlark/chain";
import { asAddress } from "@/lib/address";
import { api, errorText } from "@/lib/http";
import { csvCell, formatTokenAmount, formatWhen, parseTokenAmount, shortAddress } from "@/lib/money";
import { useApiQuery, useAppConfig, useMe } from "@/lib/queries";
import type { InvoiceRow } from "@/lib/types";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { ChainPanel } from "@/components/chain-panel";
import { Alert, Button, CopyButton, EmptyState, ErrorState, Field, LoadingBlock, Money, PhaseRail, QueryState, TxLink, type WalletPhase } from "@/components/ui";

type Order = { id: string; status: string; ledger: string; gross: string; createdAt?: string };
type Note = { id: string; title: string; body: string; createdAt?: string; readAt?: string | null };

export function Overview() {
  const me = useMe();
  const signedIn = Boolean(me.data?.user);
  const invoices = useApiQuery<{ invoices: InvoiceRow[] }>(["invoices"], "/api/v1/invoices", signedIn);
  const orders = useApiQuery<{ orders: Order[] }>(["orders"], "/api/v1/orders", signedIn);
  const notes = useApiQuery<{ notifications: Note[] }>(["notifications"], "/api/v1/notifications", signedIn);
  if (me.isLoading) return <LoadingBlock />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) {
    return (
      <EmptyState title="Sign in required" body="The workspace reads your session from SETTLARK. It does not invent an account." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />
    );
  }
  const org = me.data.organization;
  return (
    <div className="grid gap-6">
      <section>
        <h2 className="font-display text-4xl">{me.data.user.displayName || "Account"}</h2>
        <p className="mt-2 text-sm text-muted">{org ? `${org.name} · ${me.data.membership?.role ?? "member"}` : "No organization yet. Create one in Settings."}</p>
      </section>
      <Panel title="Invoices" query={invoices} empty="No invoices in this workspace.">
        <ul className="grid gap-2 text-sm">
          {invoices.data?.invoices.slice(0, 5).map((row) => (
            <li key={row.id} className="flex justify-between gap-3">
              <span>{row.number}</span>
              <span><Money base={row.amount} /> · {row.status}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Orders" query={orders} empty="No orders in this workspace.">
        <ul className="grid gap-2 text-sm">
          {orders.data?.orders.slice(0, 5).map((row) => (
            <li key={row.id} className="flex justify-between gap-3">
              <span>{row.status}</span>
              <span>{row.ledger} · <Money base={row.gross} /></span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Notifications" query={notes} empty="No notifications.">
        <ul className="grid gap-2 text-sm">
          {notes.data?.notifications.slice(0, 5).map((row) => (
            <li key={row.id}>
              <span className="font-medium">{row.title}</span>
              <span className="text-muted"> · {formatWhen(row.createdAt)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function Panel({ title, query, empty, children }: { title: string; query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => void; data?: unknown }; empty: string; children: ReactNode }) {
  return (
    <section className="card p-4">
      <h3 className="font-display text-2xl">{title}</h3>
      <div className="mt-3">
        <QueryState loading={query.isLoading} error={query.isError ? query.error : null} onRetry={() => void query.refetch()} isEmpty={false}>
          {query.data ? children : <EmptyState title="Nothing yet" body={empty} />}
        </QueryState>
      </div>
    </section>
  );
}

export function WalletSection() {
  const config = useAppConfig();
  const me = useMe();
  const { address, isConnected } = useAccount();
  const walletChain = useChainId();
  const { disconnect } = useDisconnect();
  const [qr, setQr] = useState<string | null>(null);
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [phase, setPhase] = useState<WalletPhase>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [hash, setHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signedIn = Boolean(me.data?.user);
  const transactions = useApiQuery<{ transactions: { id: string; kind: string; txHash: string | null; amount: string; status: string }[] }>(["transactions"], "/api/v1/transactions", signedIn);
  const tokenAddress = asAddress(config.data?.token.address);
  const target = config.data?.chainId;
  const native = useBalance({ address, chainId: target, query: { enabled: Boolean(address && target) } });
  const tokenBalance = useReadContract({
    address: tokenAddress ?? undefined,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: target,
    query: { enabled: Boolean(address && tokenAddress && target) },
  });

  useEffect(() => {
    if (!address) return;
    let stop = false;
    void import("qrcode").then((mod) => mod.toDataURL(address, { margin: 1, width: 196 })).then((url) => {
      if (!stop) setQr(url);
    });
    return () => {
      stop = true;
    };
  }, [address]);

  if (config.isLoading) return <LoadingBlock label="Loading chain configuration" />;
  if (config.isError || !config.data) return <ErrorState message={errorText(config.error)} onRetry={() => void config.refetch()} />;
  const wrongChain = Boolean(isConnected && walletChain !== config.data.chainId);
  const shown: WalletPhase = !isConnected ? "disconnected" : wrongChain ? "wrong_chain" : phase;

  async function transfer() {
    if (!tokenAddress || !address) return;
    setError(null);
    try {
      const value = parseTokenAmount(amount, config.data?.token.decimals ?? 6);
      const to = asAddress(recipient);
      if (!to) throw new Error("Invalid address");
      setPhase("awaiting_signature");
      setDetail(`Transfer ${formatTokenAmount(value)} ${config.data?.token.symbol ?? "tUSD8"} to ${to}. You sign this directly.`);
      const tx = await writeContract(wagmiConfig, {
        address: tokenAddress,
        abi: erc20Abi,
        functionName: "transfer",
        args: [to, value],
        chainId: knownChainId(target),
      });
      setHash(tx);
      setPhase("submitted");
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash: tx });
      if (receipt.status !== "success") {
        setPhase("failed");
        setDetail("The receipt was not successful.");
        return;
      }
      setPhase("confirmed");
      setDetail("Wallet receipt succeeded. This direct transfer is not an invoice settlement.");
    } catch (reason) {
      setPhase("failed");
      const message = errorText(reason);
      setDetail(message);
      setError(message);
    }
  }

  function downloadCsv() {
    const rows = transactions.data?.transactions ?? [];
    const header = ["id", "kind", "txHash", "amount", "status"];
    const lines = [header.join(",")].concat(rows.map((row) => header.map((key) => csvCell(String(row[key as keyof typeof row] ?? ""))).join(",")));
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "settlark-transactions.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="grid gap-6">
      <section className="card p-4">
        <h2 className="font-display text-3xl">Balances</h2>
        <p className="mt-1 text-sm text-muted">{config.data.chainName} · chain {config.data.chainId}</p>
        {!isConnected ? (
          <WalletPicker className="mt-4" />
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className="text-sm" title={address}>{shortAddress(address ?? "")}</p>
            <CopyButton value={address ?? ""} label="Copy address" />
            <Button variant="ghost" small onClick={() => disconnect()}>Disconnect</Button>
          </div>
        )}
        {qr && address ? <img src={qr} alt={`QR code for ${address}`} className="mt-4 rounded-xl bg-white p-2" width={196} height={196} /> : null}
        <dl className="mt-4 grid gap-2 text-sm">
          <div className="flex justify-between"><dt>{config.data.nativeSymbol}</dt><dd className="num">{native.data ? formatTokenAmount(native.data.value, native.data.decimals) : native.isLoading ? "Loading" : "—"}</dd></div>
          <div className="flex justify-between"><dt>{config.data.token.symbol}</dt><dd className="num">{typeof tokenBalance.data === "bigint" ? formatTokenAmount(tokenBalance.data, config.data.token.decimals) : tokenBalance.isLoading ? "Loading" : "—"}</dd></div>
        </dl>
        {!tokenAddress ? <p className="mt-3 text-sm text-danger">Contract not deployed</p> : null}
        {native.isError ? <p className="mt-2 text-sm text-danger">{errorText(native.error)}</p> : null}
        {tokenBalance.isError ? <p className="mt-2 text-sm text-danger">{errorText(tokenBalance.error)}</p> : null}
        <a className="mt-4 inline-block text-sm text-teal" href={config.data.faucet || "https://faucet.qday.info/"} target="_blank" rel="noreferrer">Open the tUSD8 faucet</a>
      </section>
      <section className="card grid gap-3 p-4">
        <h2 className="font-display text-3xl">Transfer</h2>
        <p className="text-sm text-muted">Direct ERC-20 transfer. No backend signature. Example amounts you type are your own instruction, not live volume.</p>
        <PhaseRail phase={shown} detail={detail} />
        {hash ? <TxLink hash={hash} chainId={target} /> : null}
        {wrongChain ? <ChainPanel targetChainId={target} /> : null}
        <Field label="Recipient">
          <input className="input" value={recipient} onChange={(event) => setRecipient(event.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={`Amount (${config.data.token.symbol})`}>
          <input className="input" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        {error ? <Alert>{error}</Alert> : null}
        <Button disabled={!isConnected || wrongChain || !tokenAddress || phase === "awaiting_signature" || phase === "submitted"} loading={phase === "awaiting_signature" || phase === "submitted"} loadingState="sending" onClick={() => void transfer()}>Transfer</Button>
      </section>
      <section className="card p-4">
        <h2 className="font-display text-2xl">API transactions</h2>
        {!signedIn ? <p className="mt-2 text-sm text-muted">Sign in to export invoice transactions recorded by the API.</p> : null}
        {signedIn ? (
          <QueryState loading={transactions.isLoading} error={transactions.error} onRetry={() => void transactions.refetch()} isEmpty={!transactions.data?.transactions.length} empty={<EmptyState title="No recorded transactions" body="Paid invoices with a transaction hash will appear here." />}>
            <Button variant="ghost" className="mt-3" onClick={downloadCsv} disabled={!transactions.data?.transactions.length}>Download CSV</Button>
          </QueryState>
        ) : null}
      </section>
    </div>
  );
}

export function TransactionsSection() {
  const me = useMe();
  const config = useAppConfig();
  const query = useApiQuery<{ transactions: { id: string; kind: string; txHash: string | null; amount: string; status: string }[] }>(["transactions"], "/api/v1/transactions", Boolean(me.data?.user));
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Transactions come from your workspace invoices." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
  const rows = query.data?.transactions ?? [];
  return (
    <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && rows.length === 0} empty={<EmptyState title="No transactions" body="Only invoices with a stored transaction hash are listed." />}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Workspace transactions</caption>
          <thead>
            <tr className="border-b border-line">
              <th className="py-2" scope="col">Kind</th>
              <th className="py-2" scope="col">Amount</th>
              <th className="py-2" scope="col">Status</th>
              <th className="py-2" scope="col">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-line">
                <td className="py-2">{row.kind}</td>
                <td className="py-2"><Money base={row.amount} /></td>
                <td className="py-2">{row.status}</td>
                <td className="py-2"><TxLink hash={row.txHash} chainId={config.data?.chainId} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </QueryState>
  );
}

export function PayrollSection() {
  const me = useMe();
  const config = useAppConfig();
  const [csv, setCsv] = useState("recipient,amount");
  const [preview, setPreview] = useState<{ rows: { recipient: string; amount: string }[]; total: string; execution: string } | null>(null);
  const [batch, setBatch] = useState<{ id: string; batchKey?: string; rowsHash?: string; total?: string; expiry?: string; rows?: { recipient: string; amount: string }[] } | null>(null);
  const [approved, setApproved] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const contract = asAddress(config.data?.contracts.batch);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Payroll drafts belong to an organization." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;

  async function run(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      return await api<Record<string, unknown>>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });
    } catch (reason) {
      setError(errorText(reason));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">CSV rows are recipient,amount in base units. Amounts you enter are instructions, not live volume. The preview endpoint is the authority.</p>
      <Field label="CSV">
        <textarea className="textarea" value={csv} onChange={(event) => setCsv(event.target.value)} spellCheck={false} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button loading={busy} disabled={busy} onClick={() => void run("/api/v1/payroll/preview", { csv }).then((body) => body && setPreview(body as typeof preview))}>Preview</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void run("/api/v1/payroll", { csv }).then((body) => {
          if (!body) return;
          const created = body.batch as { id: string; batchKey?: string; rowsHash?: string; total?: string };
          setBatch({ ...created, rows: body.rows as { recipient: string; amount: string }[] });
          setNote(String(body.execution ?? ""));
        })}>Create draft</Button>
        <Button variant="ghost" disabled={busy || !batch} onClick={() => void run(`/api/v1/payroll/${batch?.id}/approve`, { rowsHash: batch?.rowsHash }).then((body) => {
          if (!body) return;
          setApproved(true);
          setBatch((current) => (current ? { ...current, expiry: String(body.expiry ?? ""), total: String(body.total ?? current.total ?? "") } : current));
          setNote(String(body.reason ?? "Approved"));
        })}>Approve</Button>
      </div>
      {preview ? (
        <div>
          <p className="text-sm">Execution {preview.execution}. Total <Money base={preview.total} />.</p>
          <table className="mt-3 w-full text-left text-sm">
            <caption className="sr-only">Payroll preview</caption>
            <thead><tr className="border-b border-line"><th className="py-2" scope="col">Recipient</th><th className="py-2" scope="col">Amount</th></tr></thead>
            <tbody>
              {preview.rows.map((row) => (
                <tr key={row.recipient} className="border-b border-line"><td className="py-2">{shortAddress(row.recipient)}</td><td className="py-2"><Money base={row.amount} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {note ? <p className="text-sm">{note}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      <section className="rounded-2xl border border-line p-4">
        <h3 className="font-display text-2xl">On-chain batch</h3>
        {!contract ? <p className="mt-2 text-sm text-danger">Contract not deployed</p> : <p className="mt-2 text-sm text-muted">Approve the draft, then sign the batch from your wallet. The contract pulls the exact total. Approval in the app does not move tokens.</p>}
        {batch?.batchKey ? <p className="mt-2 break-all text-xs text-muted">Batch id {batch.batchKey}</p> : null}
        <Button className="mt-3" disabled={!contract || !approved || !batch?.batchKey || !batch.rows || !batch.rowsHash || !batch.expiry || busy} onClick={() => {
          if (!contract || !batch?.batchKey || !batch.rows || !batch.rowsHash || !batch.total || !batch.expiry || !knownChainId(config.data?.chainId)) return;
          const chainId = knownChainId(config.data?.chainId)!;
          setBusy(true);
          void writeContract(wagmiConfig, {
            address: contract,
            abi: batchAbi,
            functionName: "execute",
            // Exactly the approved rows, bound by rowsHash, total and approval expiry.
            args: [
              batch.batchKey as `0x${string}`,
              batch.rows.map((row) => ({ recipient: row.recipient as `0x${string}`, amount: BigInt(row.amount) })),
              batch.rowsHash as `0x${string}`,
              BigInt(batch.total),
              BigInt(Math.floor(new Date(batch.expiry).getTime() / 1000)),
            ],
            chainId,
          }).then((hash) => setNote(`Submitted ${hash}`)).catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
        }}>Execute batch</Button>
      </section>
    </div>
  );
}

export function SecuritySection() {
  const me = useMe();
  const config = useAppConfig();
  const grants = useApiQuery<{ note?: string; grants: unknown[] }>(["grants"], "/api/v1/agent/grants", Boolean(me.data?.user));
  if (me.isLoading || config.isLoading) return <LoadingBlock />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Security status is tied to your session." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
  return (
    <div className="grid gap-4">
      <section className="card p-4">
        <h2 className="font-display text-3xl">Session</h2>
        <p className="mt-2 text-sm">Email {me.data.user.email ?? "not set"} · {me.data.user.emailVerifiedAt ? "verified" : "not verified"}</p>
        <p className="mt-1 text-sm text-muted">Wallets {me.data.wallets?.length ?? 0}. Primary {me.data.wallets?.find((wallet) => wallet.isPrimary)?.address ?? "none"}.</p>
        <Link href="/security" className="mt-3 inline-block text-sm text-teal">Public trust limits</Link>
      </section>
      {config.isError ? <ErrorState message={errorText(config.error)} onRetry={() => void config.refetch()} /> : null}
      {config.data?.capabilities ? (
        <ul className="card p-4 text-sm">
          {Object.entries(config.data.capabilities).map(([key, value]) => <li key={key}>{key}: {value}</li>)}
        </ul>
      ) : null}
      <QueryState loading={grants.isLoading} error={grants.error} onRetry={() => void grants.refetch()}>
        <p className="text-sm text-muted">{grants.data?.note ?? "Agent grants load with the agents section."}</p>
      </QueryState>
    </div>
  );
}

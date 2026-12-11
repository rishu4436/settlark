"use client";

import { useQuery } from "@tanstack/react-query";
import { agentVaultAbi, erc20Abi } from "@settlark/chain";
import { Landmark, LockKeyhole, ShieldCheck } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { formatUnits, type Address, type Hex } from "viem";
import { useAccount, useReadContract, useSwitchChain } from "wagmi";
import { getAccount, readContract, simulateContract, writeContract } from "wagmi/actions";
import { PageHead } from "@/components/app-shell";
import { WalletPicker } from "@/components/wallet-picker";
import { asAddress } from "@/lib/address";
import { api } from "@/lib/http";
import { useMe } from "@/lib/queries";
import { TxStillPending, txErrorText, waitForOutcome } from "@/lib/tx";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { getRecipientList, usdAmount } from "./vault-input";
import { CredentialsPanel } from "./credentials-panel";
import { ConnectMcp } from "./connect-mcp";
import { PurchaseHistory } from "./purchase-history";

type RemoteConfig = { chainId?: number; token?: unknown; vault?: unknown; enabled?: boolean };
type Operation =
  | { kind: "deposit"; units: bigint }
  | { kind: "withdraw"; units: bigint }
  | { kind: "grant"; agent: Address; expiry: bigint; per: bigint; cap: bigint; daily: bigint; recipients: Address[] }
  | { kind: "revoke"; agent: Address }
  | { kind: "freeze"; frozen: boolean };

const unitsText = (n: bigint | undefined) => n === undefined ? "—" : formatUnits(n, 6);
const labels: Record<Operation["kind"], string> = { deposit: "Deposit", withdraw: "Withdraw", grant: "Grant policy", revoke: "Revoke policy", freeze: "Update vault freeze" };
const tabs = ["deposit", "withdraw"] as const;

export function AgentPayDesk() {
  const config = useQuery({ queryKey: ["agent-pay", "config"], queryFn: () => api<RemoteConfig>("/api/v1/agent-pay/config"), staleTime: 0, retry: false });
  const me = useMe();
  const account = useAccount();
  const chain = knownChainId(config.data?.chainId);
  const token = asAddress(config.data?.token);
  const vault = asAddress(config.data?.vault);
  const enabled = Boolean(!config.isError && config.data?.enabled === true && chain && token && vault);
  const connected = account.isConnected && account.address !== undefined;
  const linked = Boolean(connected && !me.isError && me.data?.wallets?.some((entry) =>
    entry.address.toLowerCase() === account.address?.toLowerCase()));
  const active = enabled && linked && account.chainId === chain;
  const owner = active ? account.address : undefined;
  const scopedWallet = me.data?.wallets?.filter((wallet) => wallet.chainId === chain).sort((a, b) =>
    Number(b.isPrimary) - Number(a.isPrimary) || (a.verifiedAt ?? "").localeCompare(b.verifiedAt ?? ""))[0];
  const credentialOwnerMatches = Boolean(owner && scopedWallet?.address.toLowerCase() === owner.toLowerCase());
  // Remount owner-bound forms and transaction status on wallet changes.
  return (
    <>
      <PageHead title="Agent Pay" sub="Give an agent a budget, not control of your wallet." actions={
        <span className="inline-flex items-center gap-2 rounded-full border border-line bg-raised px-3 py-2 text-xs font-semibold">
          <ShieldCheck className="h-4 w-4" aria-hidden /> {chain === 44005 ? "Aevum testnet" : chain ? "Local testing" : "Testnet only"}
        </span>
      } />
      {config.isPending ? <p className="card p-5 text-sm" role="status">Checking the Agent Pay deployment…</p>
        : !enabled || !chain || !token || !vault ? (
          <section className="card grid gap-3 p-5" aria-label="Deployment status">
            <h2 className="font-semibold">Agent Pay is not available here yet</h2>
            <p className="text-sm text-muted">This workspace has no verified testnet vault configuration. Deposits, withdrawals, and policy changes are disabled.</p>
            <button className="btn btn-ghost justify-self-start" type="button" onClick={() => void config.refetch()}>Check again</button>
          </section>
        ) : (
          <VaultPanel key={`${owner ?? "locked"}:${chain}:${vault}:${token}`} chain={chain} token={token} vault={vault} owner={owner} credentialOwnerMatches={credentialOwnerMatches}
            access={!connected ? "disconnected" : !linked ? "unlinked" : !active ? "wrong-chain" : "ready"} />
        )}
    </>
  );
}

function VaultPanel({ chain, token, vault, owner, access, credentialOwnerMatches }: {
  chain: NonNullable<ReturnType<typeof knownChainId>>;
  token: Address; vault: Address; owner?: Address; credentialOwnerMatches: boolean;
  access: "disconnected" | "unlinked" | "wrong-chain" | "ready";
}) {
  const { switchChain, error: switchError, isPending: switching } = useSwitchChain();
  const [tab, setTab] = useState<(typeof tabs)[number]>("deposit");
  const [amount, setAmount] = useState("");
  const [agentText, setAgent] = useState("");
  const [perText, setPer] = useState("");
  const [capText, setCap] = useState("");
  const [dailyText, setDaily] = useState("");
  const [hours, setHours] = useState("24");
  const [recipientText, setRecipients] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [pendingReceipt, setPendingReceipt] = useState<Hex | null>(null);
  const [status, setStatus] = useState<{ message: string; error?: boolean; hash?: Hex } | null>(null);
  const agent = asAddress(agentText.trim());
  const onchainToken = useReadContract({ address: vault, abi: agentVaultAbi, functionName: "token", chainId: chain });
  const decimals = useReadContract({ address: token, abi: erc20Abi, functionName: "decimals", chainId: chain });
  const tokenOK = onchainToken.data?.toLowerCase() === token.toLowerCase() && decimals.data === 6 && !onchainToken.isError && !decimals.isError;
  const balance = useReadContract({ address: vault, abi: agentVaultAbi, functionName: "balanceOfOwner", args: owner ? [owner] : undefined, chainId: chain, query: { enabled: Boolean(owner && tokenOK) } });
  const freeze = useReadContract({ address: vault, abi: agentVaultAbi, functionName: "frozen", args: owner ? [owner] : undefined, chainId: chain, query: { enabled: Boolean(owner && tokenOK) } });
  const policy = useReadContract({ address: vault, abi: agentVaultAbi, functionName: "getPolicy", args: owner && agent ? [owner, agent] : undefined, chainId: chain, query: { enabled: Boolean(owner && agent && tokenOK) } });
  const usable = Boolean(owner && tokenOK && !busy && !pendingReceipt);
  const snapshotKnown = !balance.isError && !freeze.isError && balance.data !== undefined && freeze.data !== undefined;
  const remaining = useReadContract({ address: vault, abi: agentVaultAbi, functionName: "remaining", args: owner && agent ? [owner, agent] : undefined, chainId: chain, query: { enabled: Boolean(owner && agent && tokenOK) } });
  const policyKnown = !policy.isError && policy.data !== undefined;
  const policyExpired = policyKnown && policy.data ? policy.data[1] <= BigInt(Math.floor(Date.now() / 1000)) : false;

  function setDraft(fn: () => void) {
    fn();
    setConsent(false);
  }

  function refresh() {
    void balance.refetch();
    void freeze.refetch();
    if (agent) { void policy.refetch(); void remaining.refetch(); }
  }

  async function execute(action: Operation) {
    if (!owner || !tokenOK || inFlight.current || pendingReceipt) return;
    const signer = owner;
    inFlight.current = true;
    setBusy(true);
    setStatus({ message: "Checking the testnet vault before opening your wallet." });
    let submitted: Hex | undefined;
    let approvalOnly = false;
    let verifyingReceipt = false;
    function assertSigner() {
      const current = getAccount(wagmiConfig);
      if (!current.isConnected || current.chainId !== chain || current.address?.toLowerCase() !== signer.toLowerCase()) {
        throw new Error("Wallet or network changed. Reconnect before trying again.");
      }
    }
    async function confirm(hash: Hex) {
      submitted = hash;
      setStatus({ message: "Submitted. Waiting for the wallet transaction receipt.", hash });
      verifyingReceipt = true;
      const outcome = await waitForOutcome(hash, chain);
      verifyingReceipt = false;
      // Replacement can change calldata; do not label it as the intended operation.
      if (outcome.replaced) {
        submitted = outcome.hash;
        throw new Error("The wallet replaced this transaction. Check its receipt and vault state before retrying.");
      }
      if (outcome.status !== "success") throw new Error("The testnet transaction was not successful.");
      return outcome.hash;
    }
    try {
      assertSigner();
      const [contractToken, tokenDecimals] = await Promise.all([
        readContract(wagmiConfig, { address: vault, abi: agentVaultAbi, functionName: "token", chainId: chain }),
        readContract(wagmiConfig, { address: token, abi: erc20Abi, functionName: "decimals", chainId: chain }),
      ]);
      if (contractToken.toLowerCase() !== token.toLowerCase() || tokenDecimals !== 6) throw new Error("Vault token verification failed.");
      const vaultCall = { address: vault, chainId: chain, abi: agentVaultAbi, account: signer } as const;
      if (action.kind === "deposit") {
        if (await readContract(wagmiConfig, { ...vaultCall, functionName: "frozen", args: [signer] })) throw new Error("Unfreeze the vault before depositing.");
        const tokenCall = { address: token, chainId: chain, abi: erc20Abi, account: signer } as const;
        const walletBalance = await readContract(wagmiConfig, { ...tokenCall, functionName: "balanceOf", args: [signer] });
        if (walletBalance < action.units) throw new Error("Your connected wallet does not have enough testnet tUSD8.");
        const readAllowance = () => readContract(wagmiConfig, { ...tokenCall, functionName: "allowance", args: [signer, vault] });
        if (await readAllowance() !== action.units) {
          const approval = await simulateContract(wagmiConfig, { ...tokenCall, functionName: "approve", args: [vault, action.units] });
          if (!approval.result) throw new Error("The configured token did not accept the exact allowance.");
          assertSigner();
          setStatus({ message: "Sign the exact tUSD8 approval in your wallet. The deposit is a separate transaction." });
          approvalOnly = true;
          await confirm(await writeContract(wagmiConfig, approval.request));
          if (await readAllowance() !== action.units) throw new Error("The exact allowance was not verified. Deposit was not sent.");
        }
      }
      function beforeSigning() {
        assertSigner();
        setStatus({ message: `Review and sign: ${labels[action.kind]}.`, hash: submitted });
      }
      let txHash: Hex;
      switch (action.kind) {
        case "deposit": {
          const prepared = await simulateContract(wagmiConfig, { ...vaultCall, functionName: "deposit", args: [action.units] });
          beforeSigning();
          txHash = await writeContract(wagmiConfig, prepared.request);
          break;
        }
        case "withdraw": {
          const prepared = await simulateContract(wagmiConfig, { ...vaultCall, functionName: "withdraw", args: [action.units] });
          beforeSigning();
          txHash = await writeContract(wagmiConfig, prepared.request);
          break;
        }
        case "grant": {
          const prepared = await simulateContract(wagmiConfig, { ...vaultCall, functionName: "grant", args: [action.agent, action.expiry, action.per, action.cap, action.daily, action.recipients] });
          beforeSigning();
          txHash = await writeContract(wagmiConfig, prepared.request);
          break;
        }
        case "revoke": {
          const prepared = await simulateContract(wagmiConfig, { ...vaultCall, functionName: "revoke", args: [action.agent] });
          beforeSigning();
          txHash = await writeContract(wagmiConfig, prepared.request);
          break;
        }
        case "freeze": {
          const prepared = await simulateContract(wagmiConfig, { ...vaultCall, functionName: "setFrozen", args: [action.frozen] });
          beforeSigning();
          txHash = await writeContract(wagmiConfig, prepared.request);
          break;
        }
      }
      approvalOnly = false;
      const hash = await confirm(txHash);
      setStatus({ message: `${labels[action.kind]} confirmed on-chain.`, hash });
      if (action.kind === "deposit" || action.kind === "withdraw") setAmount("");
      if (action.kind === "grant") setConsent(false);
    } catch (error) {
      if (error instanceof TxStillPending) {
        setPendingReceipt(error.hash);
        setStatus({ message: "Receipt still pending. Check its status before signing again.", hash: error.hash });
      } else if (verifyingReceipt && submitted) {
        setPendingReceipt(submitted);
        setStatus({ message: "Could not verify the submitted receipt. Check its status before signing again.", hash: submitted });
      } else {
        setStatus({ message: approvalOnly && submitted ? `Deposit not sent. A token approval may remain. ${txErrorText(error).replace(" Nothing was sent.", "")}` : txErrorText(error), error: true, hash: submitted });
      }
    } finally {
      refresh();
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function checkPending() {
    if (!pendingReceipt || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const outcome = await waitForOutcome(pendingReceipt, chain);
      setPendingReceipt(null);
      setStatus({ message: `Transaction ${outcome.replaced ? "was replaced" : outcome.status === "success" ? "succeeded" : "did not succeed"}. Check the updated vault before signing another action.`, hash: outcome.hash });
      refresh();
    } catch (cause) {
      setStatus({ message: cause instanceof TxStillPending ? "The receipt is still pending." : "The receipt could not be verified. Check your wallet or try again.", hash: pendingReceipt });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function funds(event: FormEvent) {
    event.preventDefault();
    const units = usdAmount(amount);
    if (!units || (tab === "withdraw" && (balance.data === undefined || units > balance.data))) {
      setStatus({ message: "Enter an amount within the available balance, using at most six decimals.", error: true });
      return;
    }
    void execute({ kind: tab, units });
  }

  function grant(event: FormEvent) {
    event.preventDefault();
    const per = usdAmount(perText);
    const cap = usdAmount(capText);
    const daily = usdAmount(dailyText);
    const recipients = getRecipientList(recipientText);
    if (!agent || agent.toLowerCase() === owner?.toLowerCase() || !per || !cap || !daily || per > daily || daily > cap ||
      !/^\d{1,3}$/.test(hours) || Number(hours) < 1 || Number(hours) > 720 || !recipients || recipients.some((recipient) => [owner, agent, vault].includes(recipient)) || !consent) {
      setStatus({ message: "Check the agent address, cap order (per payment ≤ daily ≤ total), expiry (1–720 hours) and 1–24 unique recipients other than the owner, agent or vault.", error: true });
      return;
    }
    void execute({ kind: "grant", agent, expiry: BigInt(Math.floor(Date.now() / 1000) + Number(hours) * 3600), per, cap, daily, recipients });
  }

  return (
    <div className="grid gap-5">
      <section className="card grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_auto]" aria-label="Vault overview">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm text-muted"><Landmark className="h-4 w-4" aria-hidden /> Owner vault</div>
          <p className="mt-2 break-all font-display text-3xl">{unitsText(balance.isError ? undefined : balance.data)} <span className="text-base text-muted">tUSD8</span></p>
          <p className="mt-2 text-sm text-muted">Only the connected owner wallet signs deposits, withdrawals, and policy changes. Agents can use only the budget you grant.</p>
          {chain !== 44005 ? <p className="mt-1 text-xs text-muted">Local balances do not represent public testnet funds.</p> : null}
          <p className="mt-3 break-all font-mono text-xs text-muted">Vault: {vault}</p>
        </div>
        <div className="grid content-start items-start gap-2">
          {access === "disconnected" ? <WalletPicker />
            : access === "unlinked" ? <p className="text-sm">Connect a wallet verified on this account.</p>
            : access === "wrong-chain" ? <button type="button" className="btn btn-primary" disabled={switching} onClick={() => switchChain({ chainId: chain })}>Switch to {chain === 44005 ? "Aevum testnet" : "local chain"}</button>
              : <button type="button" className={`btn ${freeze.data === true ? "btn-ghost" : "btn-danger"}`}
                disabled={!usable || !snapshotKnown} onClick={() => void execute({ kind: "freeze", frozen: !freeze.data })}>
                <LockKeyhole className="h-4 w-4" aria-hidden /> {freeze.data === true ? "Unfreeze vault" : "Freeze vault"}
              </button>}
          {switchError ? <p className="text-sm" role="alert">{txErrorText(switchError)}</p> : null}
          {freeze.data === true ? <p className="text-xs text-muted">Agent spending and deposits are frozen. The owner can still withdraw.</p> : null}
        </div>
      </section>
      {!tokenOK ? <p className="card p-4 text-sm" role="status">{onchainToken.isPending || decimals.isPending ? "Verifying the vault token on-chain…" : "The configured vault token could not be verified. Signing is disabled."}</p> : null}
      {owner && tokenOK && !snapshotKnown ? <p className="card p-4 text-sm" role="status">{balance.isError || freeze.isError ? "Couldn’t read the owner vault. Refresh before making changes." : "Reading the owner vault…"}</p> : null}
      {status ? <div className="card grid gap-1 p-4 text-sm" role={status.error ? "alert" : "status"}>
        <p>{status.message}</p>
        {status.hash ? <p className="break-all font-mono text-xs text-muted">Transaction: {status.hash}</p> : null}
        {pendingReceipt ? <button className="btn btn-ghost btn-small justify-self-start" disabled={busy} type="button" onClick={() => void checkPending()}>Check receipt</button> : null}
      </div> : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]">
        <section className="card grid min-w-0 gap-4 p-5" aria-label="Manage vault funds">
          <h2 className="font-display text-xl">Manage funds</h2>
          <div className="grid grid-cols-2 gap-2" aria-label="Fund action">{tabs.map((name) =>
            <button key={name} type="button" disabled={busy} className={`btn capitalize ${tab === name ? "btn-primary" : "btn-ghost"}`} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
          <form className="grid gap-3" onSubmit={funds}>
            <label className="grid gap-1 text-sm">Amount · tUSD8
              <input className="input" inputMode="decimal" type="text" maxLength={25} placeholder="0.00" value={amount} disabled={busy} onChange={(event) => setAmount(event.target.value)} required />
            </label>
            <p className="text-xs text-muted">{tab === "deposit" ? "May require two wallet transactions: exact token approval, then vault deposit." : "Funds return to the owner wallet, not a third-party address."}</p>
            <button className="btn btn-primary" type="submit" disabled={!usable || !snapshotKnown || (tab === "deposit" && freeze.data === true)}>{tab === "deposit" ? "Deposit tUSD8" : "Withdraw tUSD8"}</button>
          </form>
        </section>
        <section className="card grid min-w-0 gap-4 p-5" aria-label="Manage agent permissions">
          <h2 className="font-display text-xl">Agent spending policy</h2>
          <p className="text-sm text-muted">Look up an agent by its signing address, then grant or replace a budget. Only listed recipients may be paid.</p>
          <form className="grid gap-3" onSubmit={grant}>
            <fieldset className="grid min-w-0 gap-3" disabled={busy}>
              <label className="grid min-w-0 gap-1 text-sm">Agent signing address
                <input className="input font-mono" autoComplete="off" spellCheck={false} maxLength={42} placeholder="0x…" value={agentText} onChange={(event) => setDraft(() => setAgent(event.target.value))} required />
              </label>
              {agent && owner && tokenOK ? <div className="rounded-lg border border-line p-3 text-sm">
                {policy.isPending ? <p>Reading on-chain policy…</p>
                  : policy.isError || !policy.data ? <p>Policy state unavailable. No policy writes are enabled.</p>
                    : <>
                      <p className="font-semibold">{policy.data[0] === 0n ? "No policy" : policy.data[6] ? policyExpired ? "Expired" : "Policy active" : "Policy revoked"}</p>
                      {policy.data[0] > 0n ? <div className="mt-1 text-xs text-muted"><p>Epoch {policy.data[0].toString()} · {unitsText(policy.data[5])} spent / {unitsText(policy.data[3])} tUSD8 total · expires {new Date(Number(policy.data[1]) * 1000).toLocaleString()}</p><p className="mt-1">Maximum next payment: {unitsText(remaining.isError ? undefined : remaining.data)} tUSD8 · daily cap resets at 00:00 UTC.</p></div> : null}
                    </>}
                <button type="button" className="btn btn-danger btn-small mt-2" disabled={!usable || !policyKnown || policy.data?.[6] !== true} onClick={() => void execute({ kind: "revoke", agent })}>Revoke policy</button>
              </div> : null}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm">Per payment · tUSD8<input className="input" inputMode="decimal" maxLength={25} value={perText} onChange={(event) => setDraft(() => setPer(event.target.value))} required /></label>
                <label className="grid gap-1 text-sm">Daily cap · tUSD8<input className="input" inputMode="decimal" maxLength={25} value={dailyText} onChange={(event) => setDraft(() => setDaily(event.target.value))} required /></label>
                <label className="grid gap-1 text-sm">Overall cap · tUSD8<input className="input" inputMode="decimal" maxLength={25} value={capText} onChange={(event) => setDraft(() => setCap(event.target.value))} required /></label>
                <label className="grid gap-1 text-sm">Valid for · hours<input className="input" type="number" min={1} max={720} step={1} value={hours} onChange={(event) => setDraft(() => setHours(event.target.value))} required /></label>
              </div>
              <label className="grid gap-1 text-sm">Allowed recipients
                <textarea className="input w-full" rows={3} maxLength={1080} placeholder="One address per line" spellCheck={false} autoComplete="off" value={recipientText} onChange={(event) => setDraft(() => setRecipients(event.target.value))} required />
              </label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> I understand this creates a new spending budget for the named agent, including when it replaces an older policy.</label>
              <button className="btn btn-primary" type="submit" disabled={!usable || !snapshotKnown || freeze.data !== false || !policyKnown || !consent}>Review policy in wallet</button>
            </fieldset>
          </form>
        </section>
      </div>
      {owner && tokenOK ? credentialOwnerMatches ? (
        <>
          <CredentialsPanel owner={owner} />
          <PurchaseHistory key={owner} owner={owner} />
          <ConnectMcp />
        </>
      ) : <p className="card p-4 text-sm text-muted">To manage Agent API credentials, connect the account’s verified primary wallet on this network.</p> : null}
    </div>
  );
}

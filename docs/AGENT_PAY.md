# Agent Pay (testnet only)

Agent Pay is a separate opt-in rail for **direct** tUSD8 service payments. Human invoices and Studio workflow escrow are unchanged. A direct payment is not escrow and does not promise a refund if an external seller fails to deliver.

## What the slice does

1. The human signs in, chooses a separate agent address, deposits tUSD8 into the vault and signs a capped grant for an explicit recipient. The agent address needs native testnet gas, not the owner's wallet or tUSD8 balance.
2. The owner issues a short-lived agent API credential. The credential can request quotes and payment preparation, but cannot move money. The agent signs the exact prepared payment locally. The vault checks owner, signer, recipient, expiry, current policy epoch, replay reference and limits.
3. The API verifies the exact transaction and single matching event at five successor blocks, then stores the service result and a receipt. The document service returns the SHA-256 fingerprint of submitted text. The Bitcoin market service returns a CoinGecko spot USD price, market cap, 24-hour volume, and 24-hour change. Both services are SETTLARK-operated integrations. A delivery failure after settlement remains associated with the original quote so the buyer can retry retrieval without paying again.
4. The owner can freeze or revoke on-chain, or withdraw their unused balance. Dropping an API credential is not a substitute for revoking the contract grant. In-flight transactions can be mined before a freeze/revoke; the chain's ordering is authoritative.

See [the buyer and MCP examples](../examples/AGENT-PAY.md). Do not paste signer material into a chat, an API request, a screenshot, the agent prompt or a shared shell log. Give a separate disposable agent only the scope and testnet gas it needs.

## Policy and accounting

- The vault holds tUSD8 in one immutable, non-upgradeable contract, with a balance per owner. No administrator, relayer or agent can withdraw an owner's balance. The only agent action is a direct transfer to an owner-allowlisted recipient. A freeze leaves withdrawal available and can be undone by that owner. Revoke permanently invalidates that particular epoch.
- A grant has a per-payment ceiling, an aggregate cap and a fixed UTC-day cap, plus a maximum 30-day lifetime and 24 unique recipients. UTC day rollover does not reset the aggregate spend. An explicitly signed regrant starts a new epoch and fresh limits; it does not make any previously paid reference reusable. Caps are per grant, not an owner-wide spending cap; all grants share the same owner balance.
- The contract rejects inexact token movements, and each successful payment reduces liabilities and credits its destination by the same amount. An agent with a compromised key can still spend to its approved recipients within unexpired limits. Service quotes and API tokens do not narrow the on-chain allowlist any further, and a signer can call the vault independently. Do not claim that the vault binds payments to the content of a document.
- Settlement is distinct from verification. A transaction can already be final even if the app is temporarily unable to show a receipt. Reuse the original quote and hash rather than paying again. No credentials or text are written on-chain; order evidence still includes public wallet addresses and amounts. The app stores the digest, not the original exact text, for this service. Do not submit sensitive material merely because the chain contains no text.

## Run locally

Use the pinned Node/pnpm workspace and the repository's Foundry setup. Apply additive migrations through `0007_agent_pay_delivery.sql` to an isolated PostgreSQL database using `pnpm db:migrate`. Deploy a local `MockUSD8` and `SettlarkAgentVault` with Foundry on Anvil 31337, then set:

```dotenv
SETTLARK_ENV=development
CHAIN_ID=31337
RPC_URL=http://127.0.0.1:8545
TUSD8_ADDRESS=<local mock address>
NEXT_PUBLIC_CHAIN_ID=31337
NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545
AGENT_PAY_ENABLED=true
AGENT_VAULT_ADDRESS=<local vault address>
AGENT_PAY_SELLER_ADDRESS=<separate local seller address>
```

Use a fresh database and session secrets (see `.env.example`). Start the web app, sign in through a wallet, visit **Agent Pay**, fund a small budget and authorize only the seller shown in discovery. Keep the flag off when chain, vault, seller or migration is unavailable. In a hosted configuration, set the flag only after verifying the vault's deployed bytecode and token and checking production/preview isolation.

## Aevum testnet release checklist (not a production deployment)

- Confirm chain **44005**, the official six-decimal tUSD8 contract and tQDAY balances from the official RPC. Only use dedicated test wallets; compare bytecode hashes against the audited candidate. Use a separate reviewed deployment from the original five product contracts.
- Confirm chain, token, database migration and canonical receipt checks before enabling the flag on a separate preview. Verify source on the explorer where supported. Do not update the existing live app for this candidate without separate authorization.
- The controlled acceptance runner can use 0.10 tUSD8 with a 0.02 single-payment cap, 0.08 aggregate cap and 0.05 daily cap. It authorizes one seller, pays 0.01 tUSD8, verifies balance deltas, resubmits the same hash, revokes and withdraws. Testnet gas including the agent top-up is capped at 0.01 tQDAY. Test policy denials by simulation on controlled test identities. Record the chain, deployment and transaction IDs **only after observing them**. An independent runtime, provider and real browser extension each require separate evidence; a scripted buyer cannot stand in for any of them.
- No native QDay session-key integration, x402, ERC-4337, relayed route, automatic refund, mainnet, arbitrary signing or third-party merchant access is included. The public [QDay documentation](https://wiki.qday.info/Knowledge/technical/developer-guide/ai-agent-development) describes native functionality, but this feature uses SETTLARK's own vault.

### Controlled live verification
After the locally verified vault and app gates pass, the same isolated acceptance harness supports an explicitly funded, disposable Aevum test identity. Use `AGENT_PAY_ALLOW_AEVUM=true` and `AGENT_PAY_TEST_KEYS_FILE` pointing to an owner-only, untracked signer file from a local secret store, then run `node apps/web/e2e/agent-pay-local.mjs --aevum` against a local isolated PostgreSQL URL. The three distinct test accounts are `owner`, `agent`, and `seller`. Never use a real wallet. This starts the app locally against Aevum; it does not deploy the app or prove extension or external-model compatibility. If an execution stops after publishing a deposit or payment, check those exact transaction hashes and the vault balance before resuming; do not rerun and pay again. The owner retains the option to freeze, revoke and withdraw remaining contract funds.

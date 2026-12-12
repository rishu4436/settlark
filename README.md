# SETTLARK

Bill anyone by @name. Get paid to your wallet. A stablecoin settlement platform for the QDay Aevum testnet (chain 44005, tUSD8).

The flagship flow is programmable commerce: a merchant publishes an immutable workflow (market data -> statistics ->
report), SETTLARK collects **signed provider quotes**, plans the cheapest in-budget route with a pre-authorized
fallback, the customer funds an on-chain escrow with exact terms and per-recipient caps, the worker executes the DAG,
verifies signed receipts and output schemas, and settles providers, the platform fee and the merchant net in one
atomic transaction — or the customer is refunded. Points and referrals are application records, not a token.

Run a public catalogue and share its physical products through Telegram from [Studio → Merchant store](docs/MERCHANT_STORE.md).

## Status (10 December 2026)

- **Local / fork verified.** See `docs/EVIDENCE.md`, `docs/BUILD_STATUS.md`, `docs/REMEDIATION.md`.
- **Live (testnet): https://settlark.vercel.app** — web app on Vercel, Postgres on Neon, worker + three demo providers on
  Render (free tiers; see `docs/DEPLOYMENT.md` for limits). Health: `/api/health`, readiness: `/api/health?ready=1`.
- **Contracts deployed on Aevum testnet** (block 5297671). Two real 0.2 tUSD8 journeys settled: one scripted locally and
  one through the hosted stack (hosted app -> hosted providers -> hosted worker); tx links in `docs/EVIDENCE.md`.
- **Audit fixes (10 Dec):** on-chain cancel, payer-bound invoices, draft/publishing/issued lifecycle, payment recovery,
  receipt attribution, one-time username claims, invoice privacy and fee estimates; verified live on testnet. See
  `docs/AUDIT-FIXES-2026-12-10.md` (status per finding, release checklist).
- Not claimed: ERC-4337, paymasters, x402, ERC-8004, independent providers, production compliance, quantum resistance.

## Wallet-first app (10 December 2026)

The wallet is the account: sign in with one signature (SIWE), with no email and no password. Each wallet can claim a
unique `@username`, and invoices go to an `@username` or a `0x` address.

| Claim | Label |
|---|---|
| Usernames: 3–20 chars `[a-z0-9_]`, unique, reserved words blocked. Claim by EIP-191 signature or session. One free change right after claiming, then once per 7 days; a released name is held 30 days. Resolver `@name ↔ 0x` | Built, Tested, Verified (live) |
| Desk `/app`: Home, Invoices (Sent/Received + chips), Activity (drawer), Pay links, People, Settings, plus quick actions | Built, Verified (live smoke) |
| Create on one screen with a live slip preview. Only recipient, items and due date are required; notes, discount/tax and sender details are optional. Tokens come from defaults, with a per-invoice toggle | Built, Verified (live) |
| Send = the creator's wallet publishes the terms to the Checkout contract (`create`) | Built, Verified (testnet tx) |
| Payer card shows the full cost upfront (amount + SETTLARK fee 0 + network fee estimate). One Pay button, no network picker, no email code. Receipt links to explorer-test.qday.info | Built, Verified (testnet tx) |
| Paid status via `/payments/confirm` (5 blocks); the worker indexer also marks paid from `Paid` logs | Verified (confirm path), Built (indexer, unchanged) |
| Real browser extension (MetaMask etc.) signing | Pending (journey used an injected test wallet bridged to Node) |
| Other tokens or chains | Not offered (Checkout settles tUSD8 on Aevum only) |

Routes: `/`, `/sign-in`, `/app`, `/app/invoices`, `/app/invoices/new` (`?mode=link` for pay links), `/app/invoices/[id]`,
`/app/activity`, `/app/links`, `/app/people`, `/app/settings`, `/invoice/[token]` (payer card + receipt), and the
legacy tools at `/studio/*`. The evidence and tx hashes are in `docs/EVIDENCE.md`.

## Agent Pay (Aevum testnet)

See [Agent Pay](docs/AGENT_PAY.md) for the opt-in scoped vault, owner grants, direct tUSD8 payments, and delivery receipts. The hosted MCP gateway can discover services, prepare payments, verify a transaction, and retrieve history. A separate agent wallet signs and broadcasts the prepared vault call. The available services return a document SHA-256 fingerprint and Bitcoin market data from CoinGecko. See [MCP gateway](docs/MCP_GATEWAY.md) for the signer boundary and [release evidence](docs/evidence/agent-pay-complete-2026-12-10.json) for the observed testnet transactions and remaining integration limits.

## Quick start (local)

```bash
pnpm install --frozen-lockfile
pnpm contracts:bootstrap && pnpm contracts:build
pnpm typecheck && pnpm lint && pnpm contracts && pnpm shanghai
TEST_DATABASE_URL=postgresql://user@127.0.0.1:5432/postgres pnpm test   # needs Postgres + anvil on PATH
pnpm --filter @settlark/web build
```

Copy `.env.example` to `apps/web/.env.local`, start Postgres, then `pnpm dev`. Contract addresses stay empty until an
authorized testnet deploy; the app then fails closed (HTTP 503) for chain actions instead of pretending.

## Layout

`contracts/` Solidity 0.8.28 (Shanghai) · `packages/core` money, roles, DAG, quotes/receipts, settlement, canonical
event verifier · `packages/agent` planner + quote collection · `packages/chain` config, ABIs, IDs · `packages/db`
schema + migrations · `apps/web` Next.js app + REST API · `apps/worker` indexer, executor, rewards · `apps/mcp` ·
`packages/sdk` · `services/providers` demo providers.

## Roadmap

The [controlled testnet pilot plan](docs/PILOT_PLAN.md) defines onboarding, success measures, and release gates. See the [hardening report](docs/hardening/REPORT.md) for branch verification and remaining work.

What is live on the Aevum testnet today, what comes next, and what a mainnet launch would need (targeted for February 2027, not
a promise) is in [`ROADMAP.md`](ROADMAP.md).

## License

MIT. See `LICENSE` and `NOTICE.md`.

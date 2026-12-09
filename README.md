# SETTLARK

Money without boundaries. A stablecoin settlement platform for the QDay Aevum testnet (chain 44005, tUSD8).

The flagship flow is programmable commerce: a merchant publishes an immutable workflow (market data -> statistics ->
report), SETTLARK collects **signed provider quotes**, plans the cheapest in-budget route with a pre-authorized
fallback, the customer funds an on-chain escrow with exact terms and per-recipient caps, the worker executes the DAG,
verifies signed receipts and output schemas, and settles providers, the platform fee and the merchant net in one
atomic transaction — or the customer is refunded. Points and referrals are application records, not a token.

## Status (9 December 2026)

- **Local / fork verified.** See `docs/EVIDENCE.md`, `docs/BUILD_STATUS.md`, `docs/REMEDIATION.md`.
- **Contracts deployed on Aevum testnet** (block 5297671) and one real 0.2 tUSD8 journey settled; addresses in `docs/DEPLOYMENT.md`. **No public web app yet**; owner actions are listed there.
- Not claimed: ERC-4337, paymasters, x402, ERC-8004, independent providers, production compliance, quantum resistance.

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

## License

MIT. See `LICENSE` and `NOTICE.md`.

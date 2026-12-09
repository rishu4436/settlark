# Architecture

Retrieval date: 7 December 2026. This describes the code in the repo. It is not a claim that any of it is deployed on Aevum.

## Network

Public chain is QDay Aevum testnet, chain id 44005 (`0xabe5`), RPC `https://rpc-test.qday.info`. The settlement token is tUSD8 at `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals, symbol tUSD8. The chain uses Shanghai and legacy transaction type 0. Local chain ids 31337 and 440050 exist for anvil and a fork. SETTLARK escrow is order-scoped authorization. It is not native ERC-4337, a bundler, or a paymaster.

Native ERC-4337 bundler, paymaster, x402 facilitator, and ERC-8004 registry addresses were not published in the sources checked. They are unavailable.

## Processes

| Piece | Role |
|---|---|
| `apps/web` | Next.js app and `/api/v1` routes. Owned outside this workstream. |
| `apps/worker` | Postgres job loop, HTTPS log indexer, reward jobs, escrow settle, webhooks, gated payroll and subscriptions. |
| `services/providers` | Three demo HTTP servers on 8781, 8782, and 8783. |
| `packages/sdk` | Typed fetch client and webhook HMAC verify. |
| `apps/mcp` | Stdio JSON-RPC MCP server. Read tools plus two draft inserts. No signing. |
| `packages/core` | Integer money, order transitions, `decideAward`, `reviewDecision`, SSRF and webhook helpers. |
| `packages/chain` | Viem clients, ABIs, Anvil key denylist. |
| `packages/db` | Drizzle schema. Not edited here. |
| `contracts` | Solidity. Not edited here. |

## Worker loop

Each cycle logs a health line with no secrets, then:

1. Polls `eth_getLogs` for configured contract addresses. Each request spans at most 1000 blocks. Checkpoints live in `indexer_checkpoints`. If the stored block hash changes, the worker rewinds 20 blocks and marks affected `chain_events` removed.
2. After 5 confirmations, re-reads the transaction receipt. Invoice, checkout, and order status change only when that receipt still contains the log. A hash on a job payload is not treated as payment.
3. Enqueues a `reward` job for a final `Paid` or `OrderSettled` log.
4. Leases one `jobs` row with `FOR UPDATE SKIP LOCKED`, heartbeats the lease, and dead-letters after `max_attempts`.

`orders.plan` must already contain typed settlement rows. The worker encodes `escrow.settle` and nothing else for agent orders. It inserts `tx_submissions` before broadcast. If the receipt is missing, it reconciles nonce and `statusOf` before sending again.

Aevum points use the season whose `ledger` is `aevum`. Sandbox points use `ledger = sandbox`. The insert is a `SELECT` from `seasons` filtered by that ledger, so a sandbox award cannot write the aevum season.

Payroll runs only when `PAYROLL_EXECUTION` is the string `true`. Subscription charges run only when `SUBSCRIPTION_EXECUTION` is the string `true`. Otherwise the job is parked and no transaction is sent.

## Demo providers

`market` fetches Frankfurter. Failure is HTTP 502 with no price. `stats` returns count, min, max, mean, and integer population variance. `report` checks the posted JSON and returns a report plus the sha256 of the canonical object. Every quote is HMAC-SHA256 with `PROVIDER_QUOTE_SECRET`. The attestation is a merchant/operator attestation, not x402. The body says `provider: "settlark-demo"`.

## What is not wired

The web `POST /api/v1/orders/:id/plan` route does not persist `orders.plan`. Until some other writer stores typed rows, the worker will not settle that order. API keys are stored hashed, but the current web routes still require a session cookie and `x-settlark-csrf`. The SDK can send a bearer token; the server does not accept it yet.

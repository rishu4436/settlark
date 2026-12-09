# Evidence

Updated 9 December 2026, 21:36 IST, on branch `remediation/full-build`. Environment: Linux, Node 22, pnpm 9.15.4,
Foundry (forge/anvil) with solc 0.8.28 (Shanghai), PostgreSQL 17 on 127.0.0.1. Every number below was produced by a
command in this session. Nothing here is a testnet transaction.

## Network reads (Aevum testnet RPC `https://rpc-test.qday.info`)

| Read | Result |
|---|---|
| `eth_chainId` | `0xabe5` (44005) |
| `tUSD8.decimals()` at `0x456569838f1d43009A91ebA4263147Afd7233483` | 6 |
| `eth_getCode` tUSD8 | 1496 bytes |
| Readiness endpoint (`/api/health?ready=1`, local `next start`) | `rpc: ok`, chain 44005, block 5294261, migrations 4, contracts `not_configured` |

## Gates

| Gate | Command | Result |
|---|---|---|
| Typecheck (9 packages) | `pnpm typecheck` | pass |
| Lint | `pnpm lint` (ESLint 9 flat + typescript-eslint) | 0 problems |
| Solidity build | `pnpm contracts:build` | pass (fresh build, via-IR, Shanghai) |
| Solidity unit + invariant | `pnpm contracts` | 44 passed, 0 failed, 0 skipped |
| Aevum fork | `forge test --root contracts --match-path 'test/fork/*.t.sol'` | 3 passed (real tUSD8 domain/decimals, checkout pays real token, escrow settles example) |
| Shanghai bytecode | `pnpm shanghai` | `shanghai ok: 36 runtime artifacts` (fresh `contracts/out`) |
| ABI drift | `pnpm abis:check` | no diff |
| Workspace tests | `TEST_DATABASE_URL=... pnpm test` | 71 passed, 0 failed, 0 skipped (table below) |
| Next.js production build | `pnpm --filter @settlark/web build` | pass, 19 routes |

Invariant campaign: `invariant_conservation`, `invariant_solvency`, `invariant_policyPerOrder` — 128 runs, 6144 calls, 0 reverts, multiple orders.

| Package | Tests | Runs against |
|---|---|---|
| `@settlark/core` | 24 | unit |
| `@settlark/agent` | 7 | unit (planner, terms, regressions) |
| `@settlark/sdk` | 3 | unit (fake fetch) |
| `@settlark/providers` | 3 | real HTTP servers on 127.0.0.1 |
| `@settlark/chain` | 8 | local anvil (ID parity with Solidity, deployment checks) |
| `@settlark/db` | 4 | real Postgres, blank-DB migrations |
| `@settlark/mcp` | 4 | real Postgres |
| `@settlark/web` | 12 | real route handler + Postgres |
| `@settlark/worker` | 6 | anvil + Postgres + HTTP providers (flagship e2e) |

### Flagship e2e (worker) — local anvil, not testnet

1. Happy path: all nodes executed, receipts verified, settled; indexer marks `SETTLED`. Balance deltas (tUSD8 base units):
   payer -2,000,000; providers +300,000 / +200,000 / +250,000; fee recipient +20,000; merchant +1,230,000; escrow liabilities 0.
2. Primary provider fails: planned fallback used (+350,000), still within budget.
3. Fabricated delivery (receipt hash != output): no settlement, `REFUND_PENDING`, payer refund, `REFUNDED`.
4. Agent revoked on chain: refused before any provider call.
5. Valid `OrderFunded` log with terms that differ from the plan: recorded as mismatch, no state change.
6. Revoked platform grant blocks execution; over-budget plans rejected before funding.

### Web API (real handler, real Postgres)

Unauthenticated/CSRF-less/cross-origin writes rejected; org B cannot read/issue org A's invoice or select org A;
multi-org users must select an org; viewer writes denied; invoice issue yields owner-scoped `paymentId` equal to
`paymentIdOf(...)`; admin routes need platform operator; published versions immutable and orders take economics from
the published version; margin-breaking economics rejected (422); plan fails closed (503) without escrow config;
malformed confirmations rejected; concurrent SIWE verify -> exactly one session; 21st challenge from one client -> 429.

## Screenshots (local `next start`, headless Chrome)

`docs/screenshots/{home,how-it-works,app,security,developers}-{desktop,mobile}.png` (1440x1000 and 390x844).

## Not evidenced

- No Aevum deployment, no testnet transaction hash, no explorer verification.
- No public URL.
- Browser wallet signing (approve/fund/pay) was not automated; it is typechecked and built only.
- GitHub Actions results for this branch: see the PR checks.

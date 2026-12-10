# Evidence

Updated 9 December 2026, 21:36 IST, on branch `remediation/full-build`. Environment: Linux, Node 22, pnpm 9.15.4,
Foundry (forge/anvil) with solc 0.8.28 (Shanghai), PostgreSQL 17 on 127.0.0.1. Every number below was produced by a
command in this session. The two sections "Aevum testnet deployment" and "Testnet journey" below are real Aevum testnet
transactions (chain 44005, tQDAY/tUSD8 have no cash value); everything else is local or fork.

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

## Aevum testnet deployment (TESTNET_VERIFIED for deployment and reads)

Chain id read from the RPC (`44005`) before broadcasting. Deploy block 5297671 (all five in one block). Gas used about
0.006 tQDAY at 1 gwei, legacy type 0.

| Contract | Address | Deploy tx |
|---|---|---|
| SettlarkCheckout | [`0x5dB54463FE248eb218F0909591974f065f45b656`](https://explorer-test.qday.info/address/0x5dB54463FE248eb218F0909591974f065f45b656) | [`0xd0fb91670e…`](https://explorer-test.qday.info/tx/0xd0fb91670e8ccc7f1a5436375b7fd5b5e82bfc33d5c0346417ed900a61cdd7bb) |
| SettlarkWorkflowEscrow | [`0xfB2B2CE68cCC242e3F8ddc848C40063566FfBeE2`](https://explorer-test.qday.info/address/0xfB2B2CE68cCC242e3F8ddc848C40063566FfBeE2) | [`0xe5edbcc302…`](https://explorer-test.qday.info/tx/0xe5edbcc3020cd57d11892333958c2a8c14a42085eb4eead4900850f1ec6c34f6) |
| SettlarkClaimEscrow | [`0x6C69ACca1dd83abc569042781f428309900dB0ac`](https://explorer-test.qday.info/address/0x6C69ACca1dd83abc569042781f428309900dB0ac) | [`0x49519b8ffb…`](https://explorer-test.qday.info/tx/0x49519b8ffbb606fa2449efe1cb49817fcadb6c0f922537bce64e35ef1668b98e) |
| SettlarkBatchPayout | [`0x2A44c169DB427E652B5C348A1a17245AF492e77A`](https://explorer-test.qday.info/address/0x2A44c169DB427E652B5C348A1a17245AF492e77A) | [`0xcea5edd724…`](https://explorer-test.qday.info/tx/0xcea5edd7240cda2d0f62d87290af7ffd6fc1c0b11529c27b321ace30551c7cc4) |
| SettlarkSubscription | [`0x8e79Dfc21249228B414DEc6d4f557638AA046819`](https://explorer-test.qday.info/address/0x8e79Dfc21249228B414DEc6d4f557638AA046819) | [`0xa066babf0a…`](https://explorer-test.qday.info/tx/0xa066babf0ac95e945c776e0c02d9099fc307cfd5696d2c59c310f22d502c1c91) |

Reads after deploy: code present on all five; `token()` equals the official tUSD8 on all five; escrow `guardian()` =
deployer, `paused()` = false, `totalLiabilities()` = 0. Runtime code length equals the built artifacts; differences
are confined to immutable slots. Source verification on the explorer: **not done**. JSON copy:
`docs/evidence/deployment-aevum-44005.json`.

## Testnet journey (TESTNET_VERIFIED): research-report order, scaled to 0.2 tUSD8

Run: `apps/worker/scripts/testnet-journey.ts` (9 Dec 2026, ~22:40 IST). Providers were SETTLARK-operated local
processes signing real HMAC quotes and receipts (fixture FX data); plan state lived in a scratch local Postgres. The
amounts are the 2 tUSD8 reference order divided by 10 so several journeys remain affordable.

| Item | Base units (6 decimals) | tUSD8 |
|---|---|---|
| Gross (payer pays) | 200,000 | 0.20 |
| Max provider budget | 120,000 | 0.12 |
| Providers: market 30,000 / statistics 20,000 / report 25,000 | 75,000 | 0.075 |
| Platform fee (100 bps) | 2,000 | 0.002 |
| Merchant net | 123,000 | 0.123 (61.5% of gross; floor 20%) |

Observed balance deltas (read from the token on chain): payer -200,000; merchant +123,000; fee recipient +2,000;
providers +30,000 / +20,000 / +25,000; escrow `totalLiabilities` 0 before and after; escrow status 3 (Settled);
three steps `verified`; deliverable hash equals the committed `outputHash`; order reached SETTLED only after the
indexer saw the final `OrderSettled` log (5 confirmations).

| Step | Tx | Block |
|---|---|---|
| Payer approves exactly the gross | [`0x07eee326…c57f`](https://explorer-test.qday.info/tx/0x07eee326365a53e6bfaed4b29187063cbc6294bd9a9bb4b13acb2c6877d0c57f) | 5297838 |
| Payer funds escrow (`fund`) | [`0xb0b70aa3…0846`](https://explorer-test.qday.info/tx/0xb0b70aa38ba4304bc5964a53a56676bd5bb5a66fdc294b7cbd0bfb710a660846) | 5297845 |
| Worker settles (`settle`) | [`0xbc84020b…4f9f`](https://explorer-test.qday.info/tx/0xbc84020b74d61dc3306c2894138bf386df6a6025dc894cf133affd014e9c4f9f) | 5297864 |

Receipts re-read with `cast`: all three `status = true`, type 0 (legacy). Full output:
`docs/evidence/testnet-journey-2026-12-09.json`. Not exercised on testnet: fallback, refund and revocation paths (those
are covered on local anvil).

Wallet balances afterwards (tQDAY / tUSD8): deployer 2.99408 / 0.123; worker 2.99961 / 0; payer 2.99930 / 1.8; fee
recipient 0 / 0.002. (Merchant net went to the deployer address.) The three provider payout addresses were generated for the demo; their keys
are in a chmod-600 file outside the repo.

## Hosted stack (TESTNET_VERIFIED): https://settlark.vercel.app

Hosting (9 Dec 2026, ~23:00 IST): web on Vercel (project `settlark`, production deployment of `35054d8`, protection
off), Postgres on Neon (project `settlark`, aws-us-east-1, free plan), worker + three demo providers on Render (web
service `settlark-runtime`, free plan, virginia). Secrets were set directly as host environment variables; none are in
the repo. Migrations were applied once as an explicit step (drizzle migrator, 4 migrations).

Live checks (curl from the build box):

- `GET https://settlark.vercel.app/` -> 200 (screenshot `docs/screenshots/live-settlark-vercel-app.png`).
- `GET /api/health` -> `{"live":true}`.
- `GET /api/health?ready=1` -> `chainId 44005, database ok, rpc ok, migrations 4, contracts: all five "deployed",
  indexerLag 10, ready: true`.
- `GET /api/v1/config` -> chain 44005, tUSD8 `0x4565…3483`, the five contract addresses, capabilities ERC-4337 /
  paymaster / x402 / ERC-8004 all `unavailable`.
- `GET https://settlark-runtime.onrender.com/health` -> providers `fx-primary, stats, report`, worker cycle report with
  `chainId 44005`, `signerConfigured true`, `payrollExecution false`, `subscriptionExecution false`.

### Hosted journey: 0.2 tUSD8 through the hosted app, providers and worker

Script: `apps/worker/scripts/hosted-journey.ts` (`setup`, then `run`). Setup signed in to the hosted app with SIWE as
the merchant (deployer testnet key), created an org, an agent grant for the worker address, registered the three
providers with their public HTTPS endpoints (`https://settlark-runtime.onrender.com/<id>`) and published the 0.2 tUSD8
research-report workflow. The attestation secrets the app issued were copied straight from private files into the
Render environment (never printed). Run: the hosted app collected live signed quotes from the hosted providers and
planned the order; the payer approved and funded from the build box; everything after that was the hosted worker
(indexing `OrderFunded`, calling the providers, verifying receipts, signing `settle`) and the hosted indexer.

Order `872f94e9-2991-4ef7-af1b-3e219691b77d`, on-chain order id `0x4dfeb98b…934f`. Status timeline (UTC):
QUOTED 17:37:33 -> FUNDED 17:37:59 (chain) -> RUNNING 17:38:01 -> DELIVERY_VERIFIED 17:38:01 -> SETTLEMENT_SUBMITTED
17:38:03 -> SETTLED 17:38:15 (chain), i.e. about 23:07–23:08 IST.

| Step | Tx | Block |
|---|---|---|
| Payer approves exactly the gross | [`0x5258e362…201f`](https://explorer-test.qday.info/tx/0x5258e362b6adbb1f5c97121f1db54dc7fb7a5cb851e945750d7fb3691a8a201f) | 5299773 |
| Payer funds escrow (`fund`) | [`0x82c200ab…f2f4`](https://explorer-test.qday.info/tx/0x82c200ab8b78bf36f0e12084b670a18f8e9820f421186a9de9f12922623bf2f4) | 5299779 |
| Hosted worker settles (`settle`, from `0x8Fb6…6F27`) | [`0xe136fa76…6f4f`](https://explorer-test.qday.info/tx/0xe136fa769676e711912673b28aa7c7209b1354cb127bd613c39a5a48c5856f4f) | 5299800 |

Token deltas read on chain: payer -200,000; merchant +123,000; fee recipient +2,000; providers +30,000 / +20,000 /
+25,000 (same economics as the first journey). Settle receipt re-read from the RPC: `status 0x1`. Escrow
`totalLiabilities` = 0 afterwards. Full output: `docs/evidence/hosted-journey-2026-12-09.json`.

Wallet balances afterwards (tQDAY / tUSD8): deployer 2.99408 / 0.246; worker 2.99930 / 0; payer 2.99860 / 1.6; fee
recipient 0 / 0.004.

## Browser smoke (real Chrome via Playwright) and the /sign-in crash fix

First hosted deploy returned HTTP 200 but `/sign-in` crashed on the client ("Application error: a client-side
exception"): `WalletPicker` passed a `getSnapshot` that built a new array on every call to `useSyncExternalStore`, so
React looped (minified React error #185, max update depth). `curl` could not see it. Fixed in `lib/wallets.ts` (cached,
referentially stable snapshot), added route/global error boundaries, a unit test (`apps/web/test/wallets.test.ts`) and
`apps/web/e2e/smoke.mjs` (`pnpm --filter @settlark/web smoke`, also run in CI): it opens 18 routes in Chrome with an
EIP-6963 wallet announced, opens the wallet picker on `/sign-in`, and fails on any uncaught page error, console error
or "Application error" screen. Against https://settlark.vercel.app after redeploy (commit `1c49ff8`): all routes ok
(`docs/screenshots/live-home-after-fix.png`, `docs/screenshots/live-sign-in-after-fix.png`). The same smoke run against
the pre-fix build fails on `/sign-in`.

## Wallet-first redesign (10 December 2026): @usernames and invoices to @names, TESTNET_VERIFIED

Branch `ux/wallet-first-redesign`, PR #2. Production https://settlark.vercel.app (Vercel deploy `dpl_EGgT5FH8MKza23HXHztvYcM395Xs` of `6770c03`;
the paid journey below ran on `477b6bf`, which has the same API and contract path; later commits are layout only). Migration `0004_wallet_identity` was
applied to Neon with `migrate.mjs`.

**Tested (local, real Postgres):** `packages/core/test/wallet-first.test.ts` (21 tests: handle rules, reserved words,
EIP-191 claim message round-trip with a fresh random key, tamper/stale/wrong-chain rejection, change cooldown, totals,
payer fee quote, due/status). `apps/web/test/wallet.integration.test.ts` (8 tests on the real handler: claim by
session, uniqueness (409), claim by signature, forged and stale signatures (401), cooldown (429) and hold on the
released name, resolve both ways plus unknown/invalid, send to `@name` and list Sent/Received, public invoice with
totals, contacts). `apps/web/test/totals.test.ts` checks that the browser totals match core.

**Verified on testnet through the real UI:** run with `apps/web/e2e/live-journey.mjs`. Chrome loads the deployed app.
The injected EIP-1193 wallet forwards `eth_sendTransaction` to Node, where the key is used. The page never sees a key.
Before broadcasting, the script checks that the RPC reports chain 44005. The clicks are the same as a person's: create
form, then Send invoice, then Pay. Full log: `docs/evidence/wallet-first-journey-2026-12-10.json`.

| Step | Result |
|---|---|
| Usernames | deployer `0xB55C…f110` claimed `@lark_merchant` by EIP-191 signature; payer `0x73C7…Aa6c` claimed `@lark_payer` by session; `/usernames/resolve?q=@lark_payer` returns the payer address |
| Merchant sends SL-261210-ATSK (0.02 tUSD8) to `@lark_payer`; wallet publishes terms (`Checkout.create`) | [`0x67d30164…c9c9`](https://explorer-test.qday.info/tx/0x67d301645a1473b2568a3145536809c26994364276567b84f87cbb49f0bcc9c9), block 5328976, gas 120,568 |
| Payer card shows the cost upfront | "0.02 tUSD8 + 0.00018 tQDAY (est., at most)", SETTLARK fee 0, 1 wallet confirmation (the allowance already existed) |
| Payer clicks Pay (`Checkout.pay`) | [`0x1164eeec…d0aa`](https://explorer-test.qday.info/tx/0x1164eeecab1acc2005918a0026b06f7bc1a5efd12d9f369a261dff50149dd0aa), block 5329003, gas 94,967 |
| `/payments/confirm` (5 confirmations) | invoice `paid` at 07:33:56 IST, with the tx hash recorded and the receipt rendered |
| Balances (tUSD8) | payer 1.600000 → 1.580000; merchant 0.246000 → 0.266000 |

An earlier attempt is part of the record and is not hidden. Invoice SL-261210-7DKT was created before the publish
step existed. The payer's exact approve [`0x963e01ce…8488`](https://explorer-test.qday.info/tx/0x963e01cee06d447fc9dc562d12e45f58fbe3c0022a590a755f0764172d118488)
(gas 55,568) succeeded, but `pay` would revert with `UnknownPayment` because the terms were never published. That
invoice was cancelled. The finding became the fix: sending now publishes the terms, and the payer card keeps Pay
disabled until they exist. The 20,000 allowance from that approve was consumed by the paid invoice.

The network fee shown is an **estimate, not a guaranteed maximum** (corrected after the 10 Dec audit). When the payer's
allowance is already in place the server simulates the exact `pay` call (`eth_estimateGas`) and labels the figure
"simulation"; otherwise it assumes 60k approve + 150k pay gas. Both use `eth_gasPrice` × 1.2. Gas price can rise between
the estimate and inclusion, so the wallet's own confirmation screen is the authority. On 9 Dec the real pay used
94,967 gas at about 20,001 wei, well below the assumed estimate.

Screenshots: `docs/screenshots/ux-home.png`, `ux-create-with-preview.png`, `ux-success.png`, `ux-payer-card.png`,
`ux-receipt.png`, `ux-invoice-list.png`, `ux-invoice-list-paid.png`, `ux-received-list.png`, `ux-activity-drawer.png`,
`ux-username-claim.png`, `ux-username-and-resolver.png`, `ux-mobile-create.png`.

Browser smoke against production: 27 public routes plus 9 `/app/*` routes signed in with a throwaway wallet
(`SMOKE_SIGNIN=1`). All 36 are ok with zero console errors on `6770c03`. `apps/web/e2e/mobile-overflow.mjs` loads 12 routes at
375px, including the paid invoice, and finds no horizontal scroll on any of them. The worker `/health` reports `ok:true`,
chain 44005, at 07:40 IST. Render was not redeployed because the worker code is unchanged.

## Audit fixes (10 December 2026), TESTNET_VERIFIED

`apps/web/e2e/audit-verify.ts` against https://settlark.vercel.app (Vercel `dpl_EPFghHHBdWQgHEqeTNynareGdKdv`, commit
`68b7451`), Checkout `0x5dB54463FE248eb218F0909591974f065f45b656`, 0.01 tUSD8 invoices. 25/25 checks in run 2 plus the
username-claim checks in run 1; full record in `docs/evidence/audit-fixes-2026-12-10.json`.

- Restricted invoice published with `expectedPayer` = @lark_payer:
  [create](https://explorer-test.qday.info/tx/0x28f41b9c2f8078f58dcb14ce3ac4f4008b85cd1c9735ed68d489d60afaf1aa98).
  Wrong wallet `0x28F5…5514`: simulation `UnexpectedPayer`, mined attempt
  [reverted](https://explorer-test.qday.info/tx/0x4deb2aee1d0ff999fed106c1ef36a039bb13956e75c43662ed22e028a903de29).
  Right wallet [paid](https://explorer-test.qday.info/tx/0x3bf64004b3ba3b50452253041a08b5efe0096b0f6f99716b8876f8a96c5a00b7);
  receipt shows Paid by @lark_payer.
- Cancel: API refused a DB cancel (409); [Checkout.cancel](https://explorer-test.qday.info/tx/0xe5de46171ce05d9e375cbf9a8a49d9c66a5a90d62e469cc0062d0c4a0611dab9);
  status became cancelled from the chain; paying it: simulation `IsCancelled`, mined attempt
  [reverted](https://explorer-test.qday.info/tx/0x896b2b339f45975a2fd2abdeba4e85cad663206f2c7b900f409922414eac8c65).
- Privacy: the anonymous link and another signed-in wallet got the redacted view (no memo, items or parties); the bound
  payer signed in got full details.
- Username claim: server-issued, domain-bound message with nonce and expiry; first claim succeeded, replaying the same
  signature returned 401 `replay`; the old format (400) and another domain (401) were rejected.
- Fee estimate labelled "Not a guaranteed maximum".

## Not evidenced

- No explorer source verification of the contracts.
- Hosted services run on free tiers (Render sleeps when idle); no uptime guarantee.
- Invoice create and pay were driven through the real UI with an injected wallet whose signing runs in Node, not with a real browser extension such as MetaMask. Escrow fund/settle signing in the browser is still not automated.
- GitHub Actions results for this branch: see the PR checks.

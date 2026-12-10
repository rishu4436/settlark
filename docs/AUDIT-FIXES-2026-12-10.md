# Audit fixes (10 December 2026)

Response to the 10 Dec 2026 product/security audit. Labels: **Built** (code merged on the branch), **Tested** (automated
tests, local anvil + Postgres), **Verified** (live on QDay Aevum testnet, chain 44005, against https://settlark.vercel.app),
**Pending** (not done, reason given). Live evidence: `docs/evidence/audit-fixes-2026-12-10.json` (script
`apps/web/e2e/audit-verify.ts`, key-free). Commit `68b7451`; Vercel `dpl_EPFghHHBdWQgHEqeTNynareGdKdv`; Render
`dep-dcd1juk9v7es738l0h6g`; Neon migration `0005_lifecycle_privacy_nonces`.

No contract changes were needed: `SettlarkCheckout` already had `cancel(paymentId)` and `expectedPayer` enforcement
(`UnexpectedPayer`). Addresses are unchanged (Checkout `0x5dB54463FE248eb218F0909591974f065f45b656`).

| # | Finding | Status | What changed |
|---|---|---|---|
| 1 | P0 cancel was DB-only | Built, Tested, Verified | Published invoices can only be cancelled with `Checkout.cancel` from the creator's wallet; the API refuses a DB cancel (`409 onchain_cancel_required`), records `cancelling`, and marks `cancelled` only from the final on-chain state. A payment that lands first wins (paid). Drafts never published are discarded without the chain. |
| 2 | P0 recipient-specific invoices were OPEN_PAYER | Built, Tested, Verified | Invoices to a @name/address publish with `expectedPayer` = that wallet; open pay links stay open by choice. The server verifies the submitted `create` tx binds the payer (`wrong_payer`). Wrong wallet: simulation and a mined attempt revert `UnexpectedPayer`. |
| 3 | P0 issue state | Built, Tested, Verified | `draft -> publishing -> issued` with a transition table and compare-and-set updates; idempotency keys on send (unique per creator); terms are read back from chain before `issued`; stuck `publishing`/`cancelling` recover (reverted or dropped after 15 min -> previous state). Payers never see drafts. |
| 4 | P0 payment confirmation | Built, Tested (anvil), Verified (happy path + reverts) | UI simulates before signing, checks `receipt.status`, follows replacements, times out to a resumable "still pending" state (saved locally and on the server as `pendingPayTxHash`), and auto-reconciles when the chain shows paid. Server sync clears reverted/dropped pending payments. A real replaced tx was not produced on testnet. |
| 5 | P1 receipt attribution | Built, Tested, Verified | `paid_by_address` from the canonical `Paid` event (API confirm, sync and worker); receipts say "You paid" / "Payment received" and show "Paid by". A payer other than the bound one is refused as a mismatch. |
| 6 | P1 username security | Built, Tested, Verified | Signature claims need a one-time server nonce in an EIP-4361-style message bound to the domain, URI, chain id and a <=10 min expiry; nonces are consumed atomically, so replays fail (`replay`). The old format is rejected. Identity is labelled "wallet verified"; **business verification is Pending** (fields exist, no review process). |
| 7 | P1 invoice privacy | Built, Tested, Verified | Recipient-specific invoices are private by default: the public link shows amount, status and merchant @name only; memo, items, sender details and payer identity need a signed-in party (creator, billed wallet or payer). Creators can opt in to sharing. Tokens are 128-bit random. |
| 8 | P1 fees shown as maximums | Built, Tested, Verified | Labelled "Estimated network fee ... Not a guaranteed maximum"; simulated with `eth_estimateGas` when the allowance exists (`basis: simulation`), otherwise assumed gas. |
| 9 | CI lint errors (`e2e/brand-verify.mjs`) | Verified | Already fixed in `402bd2f`; CI green on `402bd2f`, `6007d7c`, `68b7451`. |
| 10a | Worker dead-job recovery | Built, Tested, deployed | Exhausted expired leases become `dead` (visible as `deadJobs` on the runtime status); idempotent job types (reward, webhook, agent_execute) auto-requeue with backoff, max 3; permanent failures stay dead; `apps/worker/scripts/requeue-dead.ts` for operators. |
| 10b | Public programmable-service purchase journey | Pending | Needs a buyer-facing order flow without an org workspace plus escrow funding from the browser; larger product work. |
| 10c | Storefront checkout | Pending | No storefront surface exists yet; depends on 10b. |
| 10d | Release checklist | Built | Below. |

## Release checklist

1. `pnpm typecheck && pnpm lint && pnpm test` (with `TEST_DATABASE_URL` and foundry on PATH) and `forge test` in `contracts/`.
2. `pnpm --filter @settlark/web build`.
3. `gitleaks git` on the commits being pushed; push without force, never to `main`.
4. Apply new migrations to Neon before deploying code that reads new columns (they are additive).
5. Deploy web (Vercel production from the commit) and runtime (Render `settlark-runtime`, branch `remediation/full-build`).
6. Check `https://settlark-runtime.onrender.com/` (worker `ok`, `deadJobs`) and the app's `/api/health?ready=1`.
7. Run `apps/web/e2e/audit-verify.ts` on testnet (keys from env, 0.01 tUSD8 per invoice) and commit the evidence JSON.
8. If contracts change: redeploy on testnet only, update `packages/chain` config and the Vercel/Render env vars.

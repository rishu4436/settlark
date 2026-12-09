# Remediation record

Branch `remediation/full-build`, based on `main` @ `ad422ea`. Date: 9 December 2026 (IST).

Status labels used here and in `docs/BUILD_STATUS.md`:

| Label | Meaning |
|---|---|
| `IMPLEMENTED_UNVERIFIED` | Code exists; no automated test exercises it end to end. |
| `LOCAL_VERIFIED` | Exercised by automated tests on this machine (unit, real Postgres, local anvil chain, real HTTP providers). |
| `FORK_VERIFIED` | Exercised against a local fork of Aevum (real tUSD8 bytecode, chain 44005). Nothing was broadcast. |
| `TESTNET_VERIFIED` | Real Aevum transactions with receipts. **Nothing in this branch has this label.** |
| `PUBLIC_VERIFIED` | Exercised on a public HTTPS deployment. **Nothing in this branch has this label.** |
| `BLOCKED_EXTERNAL` | Needs an owner action (funded wallet, hosting account, secrets, approvals). |
| `NOT_IMPLEMENTED` | Not built. Stated so the UI and docs do not imply otherwise. |

Plain-language words in the PR: Built, Tested, Verified (local/fork), Simulated (sandbox), Pending (owner action), Blocked.

## Phase A: baseline, contracts, money model

| Defect (baseline) | Fix | Where | Status |
|---|---|---|---|
| `packages/core` typecheck failed (`TS2688 node`) | `@types/node` declared directly | `packages/core/package.json` | LOCAL_VERIFIED (`pnpm -r typecheck` all 9 packages) |
| OpenZeppelin / forge-std not tracked, CI did not install them | Pinned immutable commits, `tools/bootstrap-contracts.sh`, remappings, CI step | `contracts/`, `tools/` | LOCAL_VERIFIED |
| Escrow `reserve()`/`spend()` could exceed the order-wide provider cap (cap only checked at settle) | `spent + reserved + new <= maxProviderCost`, per-recipient caps, per-action cap, margin feasibility at every mutation; settle conserves funds with `reserved == 0` | `SettlarkWorkflowEscrow.sol` | LOCAL_VERIFIED (26 escrow tests + 3 invariants, 128 runs x 48 depth) + FORK_VERIFIED |
| Public order/payment IDs could be squatted / substituted | Owner-scoped IDs: `orderIdOf(chain, escrow, payer, ref)`, `paymentIdOf(chain, checkout, merchant, ref)`, `claimIdOf(.., funder, ..)`, `subIdOf(.., payer, ..)`; TS == Solidity parity test on anvil | contracts + `packages/chain` | LOCAL_VERIFIED |
| Arbitrary non-zero hash accepted as "delivery" | `settle(orderId, rows, refund, outputHash, receiptHash)` binds the delivery commitment; worker only publishes after signed-receipt + schema verification | escrow + worker | LOCAL_VERIFIED |
| Checkout `pay` could be redirected to other merchant/amount/terms | `pay(paymentId, merchant, amount, termsHash)` must match the created payment | `SettlarkCheckout.sol` | LOCAL_VERIFIED + FORK_VERIFIED |
| Batch payout not bound to rows/payer/expiry | `execute(batchId, rows, rowsHash, expectedTotal, expiry)`, `msg.sender` is payer; app stores `rows_hash`, approval requires matching hash | contract, `payroll.ts`, `rest.ts`, `finance.tsx` | LOCAL_VERIFIED |
| Floating-point money in places | Strict bigint parsing (`parseAmount`, `parseBps`, `feeRoundUp`); rejects floats/negatives/junk/overprecision | `packages/core/src/money.ts` | LOCAL_VERIFIED |
| Chain/token config scattered; mock token possible on 44005 | `deploymentConfig()` fails closed: wrong chain, non-official token, zero/mismatched public vs server addresses, Anvil keys on 44005 | `packages/chain` | LOCAL_VERIFIED |

## Phase B: flagship workflow (plan -> fund -> execute -> verify -> settle)

| Defect (baseline) | Fix | Status |
|---|---|---|
| `POST /orders/:id/plan` returned a provider list and a sample caps hash, not an executable plan | Collects HMAC-signed quotes from registered providers (SSRF-guarded transport), verifies each binding, runs the per-node deterministic planner (cheapest primary + in-budget fallback), derives escrow terms + recipient caps, stores `plan`, `plan_hash`, `recipients_hash`, `order_ref`, `order_key`, returns exact `fund()` args | LOCAL_VERIFIED (agent 7 tests, worker e2e) |
| Order economics came from the client form | Economics come only from the **published, immutable** workflow version; client price fields ignored | LOCAL_VERIFIED (web API test) |
| Workflow versions mutable after publish | Publish stamps `content_hash`; edits to a published version create version N+1 | LOCAL_VERIFIED |
| No customer funding UI for escrow | `OrderFlow` component: plan -> approve exact gross -> `fund(orderRef, terms, caps)` -> canonical confirmation | IMPLEMENTED_UNVERIFIED in a browser (typechecked + built; wallet signing not automated) |
| Worker advanced to `DELIVERY_VERIFIED` because a plan existed | Executor: checks plan hash, published graph, live grant + caps, on-chain status/terms/recipients/agent, expiry margin; runs DAG with idempotent steps; verifies signed receipts + output schema; fallback on failure; deliverable `outputHash`/`receiptHash`; settlement rows derived from verified charges and fresh chain state (prepaid subtracted) | LOCAL_VERIFIED (6 e2e tests on anvil + Postgres + HTTP providers) |
| `SETTLED` could be written by app code | Only from a final `OrderSettled` log whose `outputHash`/`receiptHash` match the verified delivery | LOCAL_VERIFIED |
| Demo providers returned unsigned / static data | `services/providers`: signed quote/execute/receipt, nonce idempotency, fault injection (`fail`, `bad_output`, `overcharge`, `wrong_hash`, `slow`), live FX optional (Frankfurter) or labelled fixture | LOCAL_VERIFIED (3 tests + used by e2e) |

Flagship e2e (local anvil, real Postgres, real HTTP providers), exact balance deltas asserted:
gross 2,000,000; providers 300,000 + 200,000 + 250,000; fee 20,000; merchant 1,230,000; payer -2,000,000; escrow liabilities 0.
Also: primary failure -> fallback (+350,000 to fallback provider); fabricated receipt -> `REFUND_PENDING` -> payer refund -> `REFUNDED`; on-chain agent revocation -> zero provider calls; revoked platform grant refused; over-budget plan rejected; a real but mismatched `OrderFunded` log changes nothing.

## Phase C: API, database, auth, reconciliation, developer surface

| Defect (baseline) | Fix | Status |
|---|---|---|
| Worker effects matched invoices/checkouts by payment ID alone | One canonical verifier (`verifyEvent` + `verifyReceiptContext` in core) used by web confirm and worker effects; full business context per event type | LOCAL_VERIFIED |
| Web confirm credited rewards directly | Rewards only through the worker pipeline from business-matched final events | LOCAL_VERIFIED |
| Rank-based auth; arbitrary first membership; default viewer could write | Capability matrix (owner/admin/finance/approver/viewer/agent) + separate platform operator; explicit org selection (`x-settlark-org`/`sl_org`) for multi-org users | LOCAL_VERIFIED (web API 12 tests, MCP 4 tests) |
| Risk reviews / campaign codes open to any org owner and unscoped | Platform-operator capability required; reviews carry `org_id`; audit log | LOCAL_VERIFIED |
| SIWE nonce consumed non-atomically (concurrent replay) | CAS `update ... where consumed_at is null returning`; account+wallet creation in one transaction; hex nonce (EIP-4361 alphanumeric) | LOCAL_VERIFIED (3 concurrent verifies -> exactly 1 session) |
| No rate limiting | Postgres-backed fixed-window limiter shared across instances (challenge, verify, email, confirm, plan, public reads) | LOCAL_VERIFIED (21st challenge -> 429) |
| Health mixed liveness/readiness | `/api/health` liveness; `/api/health?ready=1` DB + migration count + RPC chain id + contract code + indexer lag, no secrets | LOCAL_VERIFIED (curl, see EVIDENCE) |
| Missing DB constraints for idempotency | Unique quote nonce, `(run_id,node_id)` steps, `(order_id,mode)` runs, `(workflow_id,version)`, payroll `batch_key`; migrations 0001-0003 | LOCAL_VERIFIED (blank DB migrate tests) |
| MCP used rank checks | Capability checks in the token-mapped org; still cannot sign or accept keys | LOCAL_VERIFIED |
| SDK lacked order/plan/confirm | `createOrder`, `planOrder`, `publishWorkflow`, `issueInvoice`, `confirmPayment`, org selection header | LOCAL_VERIFIED (3 tests) |
| No ESLint config; root scripts broken | `eslint.config.mjs` (flat, typescript-eslint), root `test`/`lint`/`contracts`/`abis:check`/`verify` | LOCAL_VERIFIED (`pnpm lint` 0 problems) |
| Single CI job | Jobs: node, contracts (bootstrap/build/test/Shanghai/ABI drift), integration (Postgres service + anvil), web-build, fork (read-only RPC, non-blocking) | IMPLEMENTED_UNVERIFIED until GitHub Actions runs on the PR |

## Phase D: Aevum and public deployment

| Item | Status | What is needed |
|---|---|---|
| Contract deployment on Aevum 44005 | BLOCKED_EXTERNAL | A dedicated, funded **test** deployer wallet (tQDAY for gas) whose key lives only in the owner's secret store; owner approval to run `contracts/script/Deploy.s.sol`. |
| Real funding/settlement journeys | BLOCKED_EXTERNAL | Deployed addresses + test payer wallet with tUSD8 + worker signer with tQDAY. |
| Public web app | BLOCKED_EXTERNAL | Hosting account approval (e.g. Vercel), managed Postgres, and the env vars in `docs/DEPLOYMENT.md`. |
| Worker + providers hosting | BLOCKED_EXTERNAL | Long-running host (Render/Fly/VM) with the worker env and provider secrets. |

## Phase E: release evidence

See `docs/EVIDENCE.md` (commands, counts, screenshots) and `docs/BUILD_STATUS.md` (module table).

## Known limitations (disclosed)

- A job that exhausts retries is dead-lettered but the order can remain in an intermediate state (`RUNNING`/`SETTLEMENT_SUBMITTED`) until an operator acts; payer-side `refundExpired` after expiry is always available on chain.
- Worker-submitted payroll would use the worker signer as payer; the authoritative model is merchant-signed batches from the browser. Keep `PAYROLL_EXECUTION=false`.
- Quote TTL vs. execution timing: execution is refused within 120 s of order expiry, but a quote that expires between plan and funding requires re-planning.
- The verifier proves signed provider receipts, output schema and hash binding. It does not prove the semantic quality of a report.
- Bearer API keys for the REST API are `NOT_IMPLEMENTED`; the SDK uses session cookie + CSRF.
- ERC-4337, paymasters, x402, ERC-8004, independent providers, production compliance and quantum resistance are **not** claimed.

# SETTLARK post-hackathon hardening

This branch is based on `d93565d`. The baseline GitHub run passed all five jobs. The frozen hackathon tag resolves to `beac77c`. [Baseline](BASELINE.md) · [Baseline CI](https://github.com/rishu4436/settlark/actions/runs/48603453146)

| Issue | Before | Branch behavior and evidence |
| --- | --- | --- |
| AP-01 · P0 | The signer compared candidate terms with the same response. | SDK validates against exact operator-approved terms. The example pins the RPC and vault runtime, checks the vault token and payment reference, applies a gas cap, simulates, and syncs the hash to a one-reference journal before broadcasting. Tests include rejected intent fields, wrong signer and chain. `05db125`, `examples/agent-pay-sign.mjs`, `packages/sdk/test/agent-pay.test.ts` |
| AP-02 · P1 | Concurrent delivery requests could overwrite results and receipt reads could contact CoinGecko. | PostgreSQL leases fence provider attempts and bound retries. Once committed, the result is immutable. The payment receipt remains readable after provider failure, with delivery retry and a versioned result hash. `05db125`, `apps/web/src/server/agent-pay-delivery.ts` |
| AP-03 · P1 | Broadcast hash was lost until finality and receipt access was tied to the original credential. | The server records a candidate separately from the verified hash. Scoped replacement credentials and owner sessions can resume verification and retry delivery. The owner UI reads saved history after refresh. `05db125`, `apps/web/src/app/app/agent-pay/purchase-history.tsx` |
| AP-04 · P2 | Per-agent limits draw from a shared balance across policies. | Existing dashboard shows the selected policy and epoch. Combined grant exposure remains incomplete. The ADR specifies a future vault design. [ADR](OWNER_VAULT_CAP_ADR.md) |
| ST-01 · P0 | Concurrent orders checked the same budget and spent increased before final settlement. | A grant row lock serializes reservations. A unique order key makes reservation idempotent. Canonical outcomes charge actual provider costs, including prepaid spend kept after a refund. Unresolved submissions retain capacity. `f423ac3`, `apps/worker/src/grant-reservations.ts` |
| ST-02 · P1 | Fetch resolved destinations again after DNS checks and buffered oversized provider responses. | Provider and webhook connections use vetted addresses with TLS host validation and reject redirects. The provider reader enforces a streaming byte cap. The worker also rechecks primary and fallback quote signatures, expiry, workflow bindings and cost limits before contacting providers. Existing job leases and dead-job recovery remain in use. `fb82a2f`, `242379c`, `packages/agent/src/transport.ts`, `apps/worker/src/execute/executor.ts` |
| ST-03 · P0 | Worker verification trusted the receipt block hash without independently rereading that height. | New effects require the canonical block hash. A worker reward test exercises a changed block hash. Reconciliation of already applied effects and deep reorgs remains open. `f423ac3`, `apps/worker/src/verifyLog.ts` |
| PAY · P1 | Shared JSON parsing was unbounded and all hosts trusted forwarding data. | Shared JSON reads stop at a byte limit. Vercel anonymous limits use its validated ingress IP. Self-hosted anonymous requests share a bucket. Invalid public claim IDs return the same 404 as unknown IDs. Unexpected API errors use a request ID and omit database query text and parameters. `05db125`, `ba74d78`, `apps/web/src/server/http.ts`, `apps/web/src/server/rateLimit.ts`, `apps/web/src/server/rest.ts`. [Vercel headers](https://vercel.com/docs/headers/request-headers) |
| RW-01–04 · P1/P2 | Invoice preparation could award issuance points, award decisions could race, and ranking loaded ledger rows into Node. | Verified publication triggers the invoice mission. Writers serialize award decisions and check season and attribution. Ranking and history use bounded SQL queries. `1421dad`, `apps/web/src/server/rewards.ts`, `apps/worker/src/rewards.ts` |
| MCP and x402 · P1/P2 | Hosted MCP accepted malformed messages and unauthenticated notifications. x402 discovery assumed Aevum support. | The hosted endpoint validates message shape, size, media type, origin, version and tool arguments. The official SDK test connects, lists and calls tools with a fixture bearer. Hosted execution returns `SIGNER_REQUIRED`. x402 reports the actual network/scheme/version tuple. `f785541`, `apps/web/test/mcp-http.test.ts`. [MCP transport specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) |
| OPS and pilot · P1/P2 | Hosted readiness reported healthy with a missing or stale worker heartbeat. | Runtime readiness degrades for a stale, unhealthy or lagging worker. Individual provider liveness remains available. The runbook covers alert thresholds, restore and incidents. `fb82a2f`. [Runbook](OPERATIONS.md) · [Pilot plan](../PILOT_PLAN.md) |

## Migration and rollout

Apply additive migrations `0008`–`0010` under the existing Postgres migration process. They add Agent Pay delivery and candidate metadata, Studio reservations, and Rewards indexes. Existing receipts and points keep their original data. Drain old workers and reconcile pre-upgrade submitted orders before starting the new accounting logic. Coordinate app and worker rollback with reconciliation of already submitted or reserved orders. [Operations and rollback](OPERATIONS.md)

The isolated PostgreSQL upgrade rehearsal applied `0008`–`0010` over the eight prior migrations and preserved an existing receipt's result, verification marker and legacy result hash. A separate dump and restore of the migrated local database matched 11 migration entries, 57 public tables, 90 public indexes and both synthetic Agent Pay quotes.

## Verification

- 194 distinct workspace tests passed across local runs, including PostgreSQL and Anvil integration. Initial runs under memory contention hit fixture timeouts. The affected suites passed in sequential reruns after correcting the proxy test fixture.
- Forge ran 55 local contract tests, including fuzz and invariants, and 3 read-only Aevum fork tests. Shanghai validation passed for 41 runtime artifacts and the regenerated ABIs matched.
- The standalone Agent Pay journey passed against a loopback web server, PostgreSQL and Anvil. It covered deposit, grant, quote and idempotency, candidate transaction, finality, receipt, tenant isolation, revoke and withdrawal.

- Chromium passed 38 route visits against the rebuilt local production bundle, including 10 authenticated visits with a disposable wallet. Sign-in, the MCP developer page and the Agent Pay screen showed keyboard focus and fit at 375 px and 1440 px. Screenshots capture local state with Agent Pay disabled because the test web bundle had no configured vault.

- The frozen dependency install, workspace typecheck, lint and Next.js production build passed. The baseline five-job GitHub run is linked above. Branch CI and staging remain pending. The branch is local pending an approved isolated preview target.
- Gitleaks reported six historical and two branch matches. Review identified test data, domain constants, a readiness expression and the public tUSD8 address.

## Rewards benchmark

On isolated local PostgreSQL with 100,000 synthetic awards and 5,000 accounts, the before and after queries returned the same top 50. The median of seven client runs was 3,423 ms for the old read plus Node aggregation and 236 ms for SQL ranking. The old hash join returned 100,000 rows in about 100 ms of database execution time. The new plan used a hash join, aggregate, sort and window rank, returning 50 rows in about 150 ms of database execution time. Other tests were running on the same machine. These are local measurements.

## Remaining gates

- Complete reorg reconciliation for historical invoices, escrow, Agent Pay and points. Expand tests for replacement transactions, crash/restart and late finality before relying on automatic recovery in a pilot.
- Add auditable operator requeue and points review, stronger reciprocal-payment detection, and alert delivery. Provider repeat calls still require durable idempotency at the provider. The worker readiness change still needs observation in approved hosting.
- Confirm provider redistribution rights, contract source verification, and production-like backup/restore with sanitized data. Preview, production and on-chain changes require their approved targets.
- The restricted signing example still needs an end-to-end broadcast test. The standalone local Agent Pay journey uses its own test signer. Independent model-driven MCP purchases, actual wallet extensions, Firefox and WebKit remain distinct verification layers. Mainnet requires independent security review, key governance, redundancy, compliance and staged limits.

## Dependency review

Vitest and PostCSS direct versions moved within their existing majors. The complete registry audit still reports 2 critical development findings in transitive `tinypool`, 11 high and 17 moderate. The production-only scan reports 11 high, 8 moderate and no critical findings. Remaining high paths include image handling (`sharp`), nested CSS tooling (`postcss`), wallet and transport dependencies (`ws` and `decode-uri-component`), and schema validation (`zod`). Test runners should remain on trusted CI or loopback. Review the remaining upgrades and their reachable surfaces before expanding the pilot.

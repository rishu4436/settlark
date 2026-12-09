# Build status

Updated 9 December 2026 (IST). Labels are defined in `docs/REMEDIATION.md`.

| Module | Status | Evidence | Remaining limitation |
|---|---|---|---|
| Workflow escrow | LOCAL_VERIFIED, FORK_VERIFIED | 26 unit + 3 invariants; fork settle | Not deployed (BLOCKED_EXTERNAL) |
| Checkout / invoices | LOCAL_VERIFIED, FORK_VERIFIED | 16 product tests, fork pay, web issue test | Not deployed |
| Claim escrow | LOCAL_VERIFIED (contract) / IMPLEMENTED_UNVERIFIED (UI) | product tests | Browser flow not automated |
| Batch payout | LOCAL_VERIFIED (contract) / IMPLEMENTED_UNVERIFIED (UI) | product tests, rowsHash binding | Worker execution must stay off |
| Subscriptions | LOCAL_VERIFIED (contract) / IMPLEMENTED_UNVERIFIED (UI) | product tests | `SUBSCRIPTION_EXECUTION` off |
| Planner + signed quotes | LOCAL_VERIFIED | agent 7, core 24 | — |
| Providers (demo) | LOCAL_VERIFIED | providers 3 + e2e | Operated by SETTLARK, not independent |
| Worker executor + indexer + rewards | LOCAL_VERIFIED | worker e2e 6 | Dead job may leave intermediate state |
| Web API + auth | LOCAL_VERIFIED | web 12 | — |
| Web UI | IMPLEMENTED_UNVERIFIED (browser) | `next build` pass, screenshots | Wallet flows not E2E-automated |
| DB + migrations | LOCAL_VERIFIED | db 4 (blank DB), 0000-0003 | — |
| SDK | LOCAL_VERIFIED | sdk 3 | Bearer API keys NOT_IMPLEMENTED |
| MCP | LOCAL_VERIFIED | mcp 4 | Single token-mapped org |
| CI | IMPLEMENTED_UNVERIFIED | `.github/workflows/ci.yml` | Runs on the PR |
| Aevum deployment | BLOCKED_EXTERNAL | — | Funded test wallet + approval |
| Public app | BLOCKED_EXTERNAL | — | Hosting + DB + secrets |
| ERC-4337, paymaster, x402, ERC-8004 | NOT_IMPLEMENTED | — | Not claimed |

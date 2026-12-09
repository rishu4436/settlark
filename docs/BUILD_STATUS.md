# Build status

Updated 7 December 2026. Status words are module states, not a percentage. Rows marked "previously recorded" were already in this file and were not re-run by the platform pass.

| Module | Status | Evidence |
|---|---|---|
| Contracts: checkout, escrow, claim, batch, subscription | LOCAL_VERIFIED | `forge test` in this session: 24 passed, 0 failed. Escrow fuzz ran 129 times inside that suite. The later platform pass did not re-run Foundry. |
| Fork against real tUSD8 | FORK_VERIFIED | That same `forge test` included AevumForkTest: token domain, checkout payment, and the 2 tUSD8 escrow settlement. Fork only. Not an Aevum deployment. |
| Core money, state, rewards, referrals | LOCAL_VERIFIED | This pass ran `pnpm --filter @settlark/core test`: Vitest, 13 passed. |
| Deterministic planner | Previously recorded as LOCAL_VERIFIED | Earlier note: `@settlark/agent` 1 passed. Not re-run in this pass. |
| API and database schema | IMPLEMENTING | Schema and `/api/v1` routes exist. Postgres was not started. |
| Web UI | IMPLEMENTING | Not browser-tested in this pass. |
| Aevum deployment | EXTERNAL_BLOCKED | No deployer key was used. No contract addresses were written. |
| ERC-4337, paymaster, x402, ERC-8004 | EXTERNAL_BLOCKED | No authoritative testnet addresses. Not simulated. |
| Worker | IMPLEMENTING | Typecheck passed. Not run against Postgres or a chain. No transaction was broadcast. |
| SDK | IMPLEMENTING | Typecheck passed. Not called against a live API in this pass. |
| MCP | LOCAL_VERIFIED for tool listing only | Typecheck passed. `node examples/mcp-client.mjs` exited 0 and listed the eight tools. Draft inserts were not executed because Postgres was down. |
| Demo providers | LOCAL_VERIFIED for the smoke calls | Stats, report, and market HTTP calls above. Market used Frankfurter. See `docs/EVIDENCE.md`. |
| Shanghai checker | LOCAL_VERIFIED against existing artifacts | `node tools/check-shanghai.mjs` on the existing `contracts/out`: 33 runtime artifacts, exit 0. `forge build` was not run in this pass. |
| Examples unconfigured path | LOCAL_VERIFIED | Both merchant and agent examples exited 1 with no network success and no transaction. |
| CI workflow | IMPLEMENTING | `.github/workflows/ci.yml` is written. This pass did not run GitHub Actions. |

The platform pass did not re-run Foundry. The earlier `forge test` in this session is the contract evidence above. Docker Desktop was not running.

# Evidence

Retrieval date: 7 December 2026.

Chain id was read as `0xabe5`. `tUSD8.decimals()` returned 6. `eth_getCode` for `0x456569838f1d43009A91ebA4263147Afd7233483` was 1496 bytes. Those reads were repeated in this platform pass against `https://rpc-test.qday.info` and matched. The token symbol used in the app is tUSD8. The chain is Shanghai and settlement transactions are legacy type 0.

Foundry unit tests and fork tests are pending in this workstream. `forge` is not on PATH here, and this pass did not run `forge test` or `forge build`. `node tools/check-shanghai.mjs` did scan 33 runtime artifacts already present in `contracts/out` and printed `shanghai ok: 33 runtime artifacts`. That is a bytecode scan of existing artifacts, not a Foundry test run. The five production contracts in that scan (`SettlarkCheckout`, `SettlarkWorkflowEscrow`, `SettlarkBatchPayout`, `SettlarkClaimEscrow`, `SettlarkSubscription`) reported no forbidden opcode.

Docker Desktop was not running when the environment was checked. `docker info` failed because the `dockerDesktopLinuxEngine` pipe was missing. Postgres was not started. The worker was not executed against a database.

`pnpm --filter @settlark/core test` was run: Vitest 3.2.4, `test/core.test.ts`, 13 passed.

Typecheck of `@settlark/worker`, `@settlark/sdk`, `@settlark/mcp`, and `@settlark/providers` passed (`tsc --noEmit`, exit 0), including the MCP `stdin.resume()` line.

Demo provider smoke, with `PROVIDER_QUOTE_SECRET` set and no RPC on the market process:

- `POST http://127.0.0.1:8782/stats` with `[1,2,3,4]` returned HTTP 200, variance 1, and an HMAC labelled merchant-operator, not x402.
- `POST http://127.0.0.1:8783/report` returned HTTP 200.
- `GET http://127.0.0.1:8781/quote` returned HTTP 200 with Frankfurter `date` `2026-12-07` and live EUR, GBP, and JPY rates. An earlier client call in the same session reported HTTP 502; the handler has no static price.

`node examples/merchant-checkout.mjs` and `node examples/agent-order.mjs` exited 1 because the API and contract env vars were unset. `node examples/mcp-client.mjs` exited 0 and printed the eight tool names. No transaction hash was produced.

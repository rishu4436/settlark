# Demo script

Retrieval date: 7 December 2026. Say only what the commands show.

1. Say that Aevum is chain 44005 and tUSD8 has 6 decimals. Do not say the contracts are deployed. The address env vars are empty until a deploy.
2. Show `GET http://127.0.0.1:8781/quote` with `PROVIDER_QUOTE_SECRET` set. The rate must come from Frankfurter. If that call returns 502, say the upstream failed. Do not type a price in its place.
3. POST a series to `http://127.0.0.1:8782/stats`. For `[1,2,3,4]` the integer variance is 1. That was the result of the smoke test on 7 December 2026.
4. POST the market and stats JSON to `http://127.0.0.1:8783/report`. Point at `canonicalSha256` and the HMAC. Say it is a SETTLARK merchant/operator attestation, not x402, and the provider is `settlark-demo`.
5. Run `node examples/mcp-client.mjs`. It prints the eight tools. Say draft tools insert rows and none of them sign.
6. Run `node examples/merchant-checkout.mjs` without env. It exits 1 and sends nothing. Do not fabricate a checkout id.
7. Do not show a settle transaction. `WORKER_SIGNER_KEY` was not used. Payroll and subscriptions stay off unless the flags are the string `true`.
8. Do not show points as a token balance. Points are ledger rows, and none were written here because Postgres was not started.

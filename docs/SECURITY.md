# Security

Updated 9 December 2026 (IST).

## Keys

`WORKER_SIGNER_KEY` is a dedicated test signer. On chain id 44005 the worker refuses Anvil's three published keys (`isPublicAnvilKey` in `@settlark/chain`). The health log records only whether a key is set. Webhook secrets and provider secrets use AES-256-GCM. The key is SHA-256 of `ENCRYPTION_KEY`, matching `apps/web/src/server/crypto.ts`, so the worker can decrypt secrets the app stored. The wire format is base64url `iv.tag.ciphertext`. Secrets are not logged.

`RELAYER_PRIVATE_KEY` is not read by this worker.

## Chain truth

Do not mark an invoice, checkout, order, payroll batch, or subscription paid from a caller-supplied hash. The indexer stores logs from `eth_getLogs`. Before it changes a financial row it loads the receipt again, checks success, the block hash, the log index, and 5 confirmations, and decodes the log from the receipt rather than from the stored JSON. Removed logs are not applied.

`POST /api/v1/payments/confirm` and the worker use the same canonical verifier from `@settlark/core` (`verifyReceiptContext` + `verifyEvent`): receipt success, configured chain and contract, canonical block hash, 5 confirmations, decoded event, and every business field (payment id, merchant, amount, terms; for escrow: payer, merchant, agent, gross, budget, fee, margin, expiry, policy, workflow hash; for settlement: output and receipt hashes). A valid but unrelated transaction is rejected. The web route never credits rewards; the worker's single reward pipeline does, only for matched final events.

Reorgs rewind the checkpoint 20 blocks and set `chain_events.removed`. A reward job re-checks the receipt and will not credit a removed event. This version does not automatically reverse an invoice that was marked paid and later reorged past finality.

## Webhooks

The body is signed with HMAC-SHA256 over `${timestamp}.${rawBody}`. `assertPublicDestination` from `@settlark/core` checks the URL and DNS. Redirects are not followed. `WEBHOOK_ALLOW_LOOPBACK=true` is honored only when `SETTLARK_ENV=development`. DNS rebinding between the lookup and the connection is a remaining limitation.

## Execution flags

`PAYROLL_EXECUTION` and `SUBSCRIPTION_EXECUTION` must be the exact string `true`. Anything else, including `false` or `1`, does not broadcast. Batches must be `approved` before payroll runs. Settlement rows have to sum to the order gross and satisfy the escrow margin check before `estimateGas`.

## MCP and CI

No MCP tool accepts a private key, calldata, or a signing request. Draft tools require the env token to map to a user who is a member of the org. CI permissions are `contents: read`. The workflow does not receive private keys.

## Money

Settlement amounts in the worker, SDK, and MCP are integers in tUSD8 base units. The SDK converts those integers to the decimal strings the current web API parses. FX rates from Frankfurter are reference quotes, not token amounts.

## Authorization

Capabilities, not ranks (`packages/core/src/roles.ts`): owner, admin, finance, approver, viewer, agent. Platform
operator is a separate user flag required for risk reviews and campaign codes. Users with several organizations must
select one (`x-settlark-org` header or `sl_org` cookie); membership is verified on every request. The same model is
used by REST, MCP and the worker (grants). Tested org A vs org B in `apps/web/test/api.integration.test.ts`.

## Sign-in and abuse controls

SIWE-style challenge bound to domain, URI, chain, hex nonce and expiry. The nonce is consumed with a compare-and-swap so
concurrent replays fail; account and wallet creation is one transaction arbitrated by the unique wallet index.
Rate limits are stored in Postgres (`rate_limits`) so they hold across serverless instances: challenge, verify, email,
payment confirmation, planning and public reads. The client key is the first `X-Forwarded-For` hop, which is only
trustworthy behind a proxy that overwrites it.

## Agent execution

Before any provider call or signature the executor checks the stored plan hash, the published graph, a live unrevoked
grant with remaining caps, and on-chain order state (status, agent not revoked, signer is the agent, terms and
recipients hash equal the plan). Provider calls go through an SSRF-guarded transport (no redirects, size and time
limits). Receipts are HMAC-verified and bound to order, node, quote nonce and output hash.

## Secret scanning

Before each push: `gitleaks detect` (or the `rg` fallback in the PR notes). No private keys, mnemonics or API keys are
committed; `.env.example` holds names only.

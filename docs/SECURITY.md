# Security

Retrieval date: 7 December 2026.

## Keys

`WORKER_SIGNER_KEY` is a dedicated test signer. On chain id 44005 the worker refuses Anvil's three published keys (`isPublicAnvilKey` in `@settlark/chain`). The health log records only whether a key is set. Webhook secrets and provider secrets use AES-256-GCM. The key is SHA-256 of `ENCRYPTION_KEY`, matching `apps/web/src/server/crypto.ts`, so the worker can decrypt secrets the app stored. The wire format is base64url `iv.tag.ciphertext`. Secrets are not logged.

`RELAYER_PRIVATE_KEY` is not read by this worker.

## Chain truth

Do not mark an invoice, checkout, order, payroll batch, or subscription paid from a caller-supplied hash. The indexer stores logs from `eth_getLogs`. Before it changes a financial row it loads the receipt again, checks success, the block hash, the log index, and 5 confirmations, and decodes the log from the receipt rather than from the stored JSON. Removed logs are not applied.

The web app also has `POST /api/v1/payments/confirm`, which fetches a receipt for a submitted hash. That route is outside this workstream. The worker does not expose an equivalent.

Reorgs rewind the checkpoint 20 blocks and set `chain_events.removed`. A reward job re-checks the receipt and will not credit a removed event. This version does not automatically reverse an invoice that was marked paid and later reorged past finality.

## Webhooks

The body is signed with HMAC-SHA256 over `${timestamp}.${rawBody}`. `assertPublicDestination` from `@settlark/core` checks the URL and DNS. Redirects are not followed. `WEBHOOK_ALLOW_LOOPBACK=true` is honored only when `SETTLARK_ENV=development`. DNS rebinding between the lookup and the connection is a remaining limitation.

## Execution flags

`PAYROLL_EXECUTION` and `SUBSCRIPTION_EXECUTION` must be the exact string `true`. Anything else, including `false` or `1`, does not broadcast. Batches must be `approved` before payroll runs. Settlement rows have to sum to the order gross and satisfy the escrow margin check before `estimateGas`.

## MCP and CI

No MCP tool accepts a private key, calldata, or a signing request. Draft tools require the env token to map to a user who is a member of the org. CI permissions are `contents: read`. The workflow does not receive private keys.

## Money

Settlement amounts in the worker, SDK, and MCP are integers in tUSD8 base units. The SDK converts those integers to the decimal strings the current web API parses. FX rates from Frankfurter are reference quotes, not token amounts.

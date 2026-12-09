# SETTLARK agent boundaries

Use this when a coding agent works in this repo.

## Read-only

These tools and paths must not sign, broadcast, or invent a transaction hash:

- MCP tools `balances`, `invoices`, `orders`, `quotes`, `rewards`, and `agent_grants`.
- `GET /api/v1/orders/:id`, invoice lists, and public checkout reads.
- Chain reads: `eth_call`, `eth_getLogs`, `eth_getCode`, `balanceOf`.
- `examples/agent-order.mjs` and `examples/mcp-client.mjs`.

A transaction hash stored on a row is evidence already recorded. Repeating it is not a new settlement.

## Records only

`create_invoice_draft` and `create_workflow_draft` insert database rows when `SETTLARK_MCP_TOKEN`, `SETTLARK_MCP_USER_ID`, and `SETTLARK_MCP_ORG_ID` map to a real user and membership. They do not sign. Amounts are integer base units.

Production should use a hashed `mcp_tokens` table (`token_hash`, `user_id`, `org_id`, `revoked_at`). That table is not in `packages/db/src/schema.ts`. Local mapping is the three environment variables on the server process. Do not accept a private key as a tool argument.

## Execution

The worker is the only process that may broadcast, and only these calls:

- `escrow.settle` with typed rows from `orders.plan`.
- `batch.execute` when `PAYROLL_EXECUTION` is exactly `true`.
- `subscription.charge` when `SUBSCRIPTION_EXECUTION` is exactly `true`.

If `WORKER_SIGNER_KEY` is missing, leave the job pending with `WORKER_SIGNER_KEY not configured`. If `CHAIN_ID` is 44005 and the key is one of Anvil's three public keys, refuse it. Do not mark an invoice, checkout, or order paid from a hash supplied by a user or a job payload. Financial status comes from `eth_getLogs`, re-checked against the receipt, after 5 confirmations.

Webhook loopback is allowed only when both `SETTLARK_ENV=development` and `WEBHOOK_ALLOW_LOOPBACK=true`.

## Do not claim

No Aevum deployment has been made by the platform workstream. ERC-4337 bundler, paymaster, x402 facilitator, and ERC-8004 registry addresses are unavailable. SETTLARK escrow is scoped authorization, not ERC-4337. Demo quotes are not x402.

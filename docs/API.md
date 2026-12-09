# API

Retrieval date: 7 December 2026. Routes below are what `apps/web/src/server` implements today. The SDK calls those paths. A bearer API key is stored by `POST /api/v1/keys` but is not accepted as authentication yet. Mutating routes use the session cookie and `x-settlark-csrf`.

## Merchant

| Method | Path | Body |
|---|---|---|
| POST | `/api/v1/checkouts` | `amount` as a tUSD8 decimal string, `recipient`, optional `successUrl` |
| GET | `/api/v1/public/checkouts/:token` | Public checkout |
| GET | `/api/v1/orders` | Orders for the session org |
| GET | `/api/v1/orders/:id` | Order plus events |
| POST | `/api/v1/orders` | Quote. `ledger: "sandbox"` stays off Aevum |
| GET | `/api/v1/invoices` | Invoice list |
| POST | `/api/v1/invoices` | `recipient` and `lines` of `description`, `quantity`, `unitPrice` |
| GET | `/api/v1/public/invoices/:token` | Public invoice |
| POST | `/api/v1/invoices/:id/issue` | Creates `paymentId` and `termsHash` |
| GET | `/api/v1/workflows` | Workflow list |
| POST | `/api/v1/workflows` | `name` and optional `graph` |

`@settlark/sdk` takes base-unit integers and converts them to the decimal strings these routes parse. It does not invent a successful response.

`POST /api/v1/payments/confirm` asks the web app to read a receipt. A 202 `confirming` body is not paid. The worker does not use this route.

## Webhooks

`POST /api/v1/webhooks` stores an encrypted secret and returns it once. Delivery POSTs use:

- `X-Settlark-Timestamp`
- `X-Settlark-Signature`: hex HMAC-SHA256 of `${timestamp}.${rawBody}`
- `X-Settlark-Event`

`verifyWebhook` in `@settlark/sdk` checks the same string with `node:crypto`, within 300 seconds by default.

## MCP

Local mapping, not a migrated table:

- `SETTLARK_MCP_TOKEN`
- `SETTLARK_MCP_USER_ID`
- `SETTLARK_MCP_ORG_ID`

The proposed production table, not created in `schema.ts`, is `mcp_tokens (id, user_id, org_id, token_hash, label, created_at, revoked_at)`.

Read-only tools: `balances`, `invoices`, `orders`, `quotes`, `rewards`, `agent_grants`.

`create_invoice_draft` and `create_workflow_draft` insert rows only for a mapped member. Invoice amounts are base units. A workflow draft with a graph is validated and stored with price `0` (unpriced). Neither tool signs.

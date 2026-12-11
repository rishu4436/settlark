# SETTLARK MCP Gateway

Hosted Streamable HTTP MCP for Agent Pay. Testnet only. Private bearer. The server never signs.

Discovery includes the document-fingerprint service and Bitcoin market data from CoinGecko. Delivery results and receipts are associated with the original quote after the vault payment is verified. A failed external delivery can be retried through the original quote without another payment.

## Endpoint

`POST https://settlark.vercel.app/api/mcp`

Auth: `Authorization: Bearer sl_agent_…` issued in **App → Agent Pay**. Unauthorized `initialize` returns HTTP 401.

Use Streamable HTTP with JSON requests and `Accept: application/json, text/event-stream`. The stateless server replies with JSON and returns HTTP 405 for a GET stream. Send the negotiated `MCP-Protocol-Version` header after initialization.

## What it can do

| Tool | Signs? |
|---|---|
| `agent_pay_discover` | No |
| `agent_pay_budget` | No |
| `agent_pay_quote` | No |
| `agent_pay_prepare` | No |
| `agent_pay_verify` | No |
| `agent_pay_receipt` | No |
| `agent_pay_retry_delivery` | No |
| `agent_pay_status` | No |
| `agent_pay_history` | No |
| `agent_pay_execute` | Never. Returns `SIGNER_REQUIRED`. |

Payments use `vault.pay()` on Aevum (`44005`) with official tUSD8. The agent wallet signs locally. Hosted MCP cannot spend.

## Setup

See [developers/mcp](https://settlark.vercel.app/developers/mcp) and `docs/integrations/`.

## Local signer

`examples/agent-pay-sign.mjs` checks prepared `vault.pay()` bytes against a local purchase intent, checks vault identity and gas bounds, simulates, and broadcasts from a disposable agent key. See the [local signer example](../examples/AGENT-PAY.md). The hosted MCP process has no access to the signer or its journal.

## Payment and delivery recovery

`agent_pay_verify` submits an existing transaction hash. Only canonical confirmation marks payment verified. The signed-in owner can recover the same quote and check a stored candidate from **Purchases and receipts**. A replacement credential can read or verify an old quote for the same user, owner, agent, chain, and configured vault. Owner history remains available for old vaults. Any verification still needs RPC access to the quote's original chain.

`agent_pay_receipt` and `agent_pay_status` only read. A confirmed receipt includes a delivery state and may have an empty result. Use `agent_pay_retry_delivery` or the REST `POST /api/v1/agent-pay/delivery/:quoteId` action on that quote. Delivery attempts use a recoverable lease and bounded backoff. The first committed result is immutable. New receipts identify the SHA-256 encoding as `sorted-json-v1` (UTF-8 JSON, object keys sorted by UTF-16 code units). Earlier hashes keep their original encoding label. Provider requests may repeat after an interruption.

## Limits

- Private bearer preview, not OAuth, not a public plugin.
- Codex CLI, Claude Code and Grok integrations have setup instructions. The local MCP SDK protocol test covers initialization, tool discovery and calls. The recorded testnet purchase used a scripted client.
- Native x402 `exact` on Signet is discovered at `https://signet.qday.info/supported`. Vault tUSD8 cannot be spent through that scheme without a separate wallet. Live x402 purchase is not enabled.
- On-chain grant is independent of the API credential. Revoke the vault policy to stop spend.

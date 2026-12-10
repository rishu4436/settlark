# SETTLARK MCP Gateway

Hosted Streamable HTTP MCP for Agent Pay. Testnet only. Private bearer. The server never signs.

Discovery includes the document-fingerprint service and Bitcoin market data from CoinGecko. Delivery results and receipts are associated with the original quote after the vault payment is verified. A failed external delivery can be retried through the original quote without another payment.

## Endpoint

`POST https://settlark.vercel.app/api/mcp`

Auth: `Authorization: Bearer sl_agent_…` issued in **App → Agent Pay**. Unauthorized `initialize` returns HTTP 401.

## What it can do

| Tool | Signs? |
|---|---|
| `agent_pay_discover` | No |
| `agent_pay_budget` | No |
| `agent_pay_quote` | No |
| `agent_pay_prepare` | No |
| `agent_pay_verify` | No |
| `agent_pay_receipt` | No |
| `agent_pay_status` | No |
| `agent_pay_history` | No |
| `agent_pay_execute` | Never. Returns `SIGNER_REQUIRED`. |

Payments use `vault.pay()` on Aevum (`44005`) with official tUSD8. The agent wallet signs locally. Hosted MCP cannot spend.

## Setup

See [developers/mcp](https://settlark.vercel.app/developers/mcp) and `docs/integrations/`.

## Local signer

`examples/agent-pay-sign.mjs` validates prepared `vault.pay()` bytes, simulates, then broadcasts from a disposable agent key. Aevum requires `AGENT_PAY_ALLOW_AEVUM=true`. Anvil keys are refused on chain 44005. The hosted MCP process never imports this script.

## Limits

- Private bearer preview, not OAuth, not a public plugin.
- This Grok Build chat is not connected to `/api/mcp`.
- Native x402 `exact` on Signet is discovered at `https://signet.qday.info/supported`. Vault tUSD8 cannot be spent through that scheme without a separate wallet. Live x402 purchase is not enabled.
- On-chain grant is independent of the API credential. Revoke the vault policy to stop spend.

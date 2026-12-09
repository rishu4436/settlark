# Platform capabilities

Retrieval date: 7 December 2026. "In code" means the repository contains an implementation. It does not mean the capability is live on Aevum.

| Capability | State |
|---|---|
| tUSD8 checkout and invoice contracts | In the Solidity sources. Not deployed by this workstream. |
| Workflow escrow with margin, caps, and agent revoke | In the Solidity sources. Scoped authorization, not ERC-4337. |
| Claim links, batch payout, bounded subscriptions | In the Solidity sources. Execution flags default off. |
| Integer money, order state machine, reward rules | `@settlark/core`. Unit tests re-run in this pass: 13 passed. |
| HTTPS log indexer and 5-block finality | `apps/worker`. Not run against Postgres here. |
| Agent settle of a stored plan | `apps/worker`. Sends only `escrow.settle`. No Aevum broadcast was made. |
| Webhook HMAC delivery | `apps/worker`, with SSRF checks. |
| Demo market, stats, and report providers | Local HTTP. Smoke-tested on 7 December 2026. Not an independent partner. |
| SDK | Typed client for the `/api/v1` routes that exist today, plus webhook verify. |
| MCP | Eight tools. Read tools and two draft inserts. No arbitrary signing. |
| ERC-4337 bundler | Unavailable. No published testnet address. |
| Paymaster | Unavailable. |
| x402 facilitator | Unavailable. Demo HMACs are not x402. |
| ERC-8004 registry | Unavailable. |
| Explorer verification | Not claimed. |
| Aevum deployment | Not done. No deployer key was used. |

Sandbox orders use the sandbox season. They are not Aevum points and they are not settled by the agent runner, which requires `ledger = aevum`.

# Submission notes

Updated 9 December 2026 (IST). **Not submitted.** Submission is the owner's action.

SETTLARK is a testnet settlement platform for tUSD8 on QDay Aevum (chain 44005). Its centerpiece is a verified
agent-commerce workflow: signed provider quotes -> deterministic plan -> capped on-chain escrow -> verified execution
-> atomic settlement or refund.

## Ready

- Corrected contracts with regression, fuzz and invariant tests; fork tests against the real tUSD8.
- End-to-end flagship flow verified locally (anvil + Postgres + HTTP providers) with exact balance deltas.
- Capability-based multi-tenant API, replay-safe sign-in, shared rate limiting, canonical chain-event verification.
- SDK and MCP aligned with the same authorization model. CI split into independent jobs.

## Blocking a full hackathon "GO"

- Contracts are not deployed on Aevum (needs a funded test deployer + approval).
- No public HTTPS app (needs hosting, managed Postgres and secrets).
- No real testnet transaction evidence yet.

## Not claimed

ERC-4337, paymasters, x402, ERC-8004, independent providers, production compliance, quantum resistance.

# Submission notes

Updated 9 December 2026 (IST). **Not submitted.** Submission is the owner's action.

SETTLARK is a testnet settlement platform for tUSD8 on QDay Aevum (chain 44005). Its centerpiece is a verified
agent-commerce workflow: signed provider quotes -> deterministic plan -> capped on-chain escrow -> verified execution
-> atomic settlement or refund.

## Ready

- Contracts deployed on Aevum testnet (block 5297671) with a real fund + settle journey (`docs/EVIDENCE.md`).

- Corrected contracts with regression, fuzz and invariant tests; fork tests against the real tUSD8.
- End-to-end flagship flow verified locally (anvil + Postgres + HTTP providers) with exact balance deltas.
- Capability-based multi-tenant API, replay-safe sign-in, shared rate limiting, canonical chain-event verification.
- SDK and MCP aligned with the same authorization model. CI split into independent jobs.

## Blocking a full hackathon "GO"

- No public HTTPS app (needs hosting, managed Postgres and secrets).
- Only one real testnet journey so far (happy path, local providers).

## Not claimed

ERC-4337, paymasters, x402, ERC-8004, independent providers, production compliance, quantum resistance.

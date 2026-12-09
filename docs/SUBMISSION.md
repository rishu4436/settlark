# Submission notes

Updated 9 December 2026 (IST). **Not submitted.** Submission is the owner's action.

SETTLARK is a testnet settlement platform for tUSD8 on QDay Aevum (chain 44005). Its centerpiece is a verified
agent-commerce workflow: signed provider quotes -> deterministic plan -> capped on-chain escrow -> verified execution
-> atomic settlement or refund.

**Live demo (Aevum testnet): https://settlark.vercel.app** — no login wall; Vercel deployment protection is off.

## Ready

- Public HTTPS app on Vercel (Next.js 15.5.29), Neon Postgres (migrations 0000–0003 applied), worker + three
  SETTLARK-operated demo providers on one Render free web service. `/api/health?ready=1` reports database, RPC chain
  44005, all five contracts deployed and indexer lag.
- A second real 0.2 tUSD8 journey ran end to end through the hosted stack and settled on chain (`docs/EVIDENCE.md`).
- Contracts deployed on Aevum testnet (block 5297671) with a real fund + settle journey (`docs/EVIDENCE.md`).

- Corrected contracts with regression, fuzz and invariant tests; fork tests against the real tUSD8.
- End-to-end flagship flow verified locally (anvil + Postgres + HTTP providers) with exact balance deltas.
- Capability-based multi-tenant API, replay-safe sign-in, shared rate limiting, canonical chain-event verification.
- SDK and MCP aligned with the same authorization model. CI split into independent jobs.

## Blocking a full hackathon "GO"

- Free-tier hosting: the Render service sleeps after ~15 minutes without traffic, so the worker/indexer pauses until
  the next request wakes it (cold start up to about a minute). Fine for a demo; not an always-on operator.
- Testnet journeys cover the happy path only (fallback, refund and revocation are covered on local anvil).
- Explorer source verification of the contracts is not done.

## Not claimed

ERC-4337, paymasters, x402, ERC-8004, independent providers, production compliance, quantum resistance.

# Submission notes

Retrieval date: 7 December 2026.

SETTLARK is a testnet settlement desk for tUSD8 on QDay Aevum (chain 44005). Merchants can invoice, take a checkout payment, and settle a capped workflow only when the escrow margin rule holds. Points and partner math are application records.

## What this platform pass added

- A Postgres-backed worker that indexes logs, awards points from confirmed `Paid` and `OrderSettled` events, and can submit `escrow.settle` from a stored plan.
- Three local demo providers with real Frankfurter rates, integer variance, and HMAC attestations.
- `@settlark/sdk` and a stdio MCP server that cannot sign an arbitrary transaction.
- Examples that refuse to run when the API or contract addresses are missing.
- CI that typechecks, runs core tests, builds and unit-tests the contracts, checks Shanghai bytecode, and builds Next.js. Permissions are contents read. No private keys.
- Docs and `skills/settlark/SKILL.md`.

## What is explicitly not true

- No Aevum deployment and no explorer verification.
- No ERC-4337 bundler, paymaster, x402 facilitator, or ERC-8004 registry. Those addresses were not in the sources we could verify.
- Escrow is SETTLARK scoped authorization, not account abstraction.
- Demo quotes are not from an independent partner.
- Foundry was not executed in this pass. Docker Desktop was not running, so the worker was not run against Postgres.
- The public tUSD8 domain is name `tUSD8`, version `2`, from QDay docs and the PQA Labs Aevum starter kit README. The starter application was not copied.

License: MIT, copyright SETTLARK contributors. See `LICENSE` and `NOTICE.md`.

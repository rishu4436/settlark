# Demo script

Updated 9 December 2026 (IST). Say only what the commands show. Until an authorized Aevum deployment exists, the demo
is **local/fork** and must be introduced that way.

## A. Local proof (works today)

1. `pnpm contracts` — 44 tests incl. invariants (conservation, solvency, per-order policy).
2. `forge test --root contracts --match-path 'test/fork/*.t.sol'` — real tUSD8 on a local fork of chain 44005. Say "fork", not "testnet".
3. `TEST_DATABASE_URL=... pnpm --filter @settlark/worker test` — the flagship journey on anvil + Postgres + three HTTP providers:
   - success: payer -2.00, providers 0.30 + 0.20 + 0.25, fee 0.02, merchant 1.23 tUSD8;
   - primary provider down -> fallback inside budget;
   - fabricated delivery -> no settlement -> refund;
   - revoked agent / grant -> refused before any provider call; over-budget plan rejected.
4. `pnpm --filter @settlark/web test` — tenant isolation, roles, immutable versions, replay-safe sign-in, rate limit.
5. Open the app locally: Workflows -> publish -> Orders -> Router -> "Plan from live quotes" shows price, provider cost
   (planned / worst case), fee, merchant net and refundable amount. Funding needs deployed contracts.

## B. Testnet journey (only after the owner deploys and funds test wallets)

Publish workflow -> create order -> plan -> approve exact gross -> fund -> wait for 5 confirmations -> worker executes
-> `OrderSettled` -> show the explorer links and balance deltas. Do not show this section until real transaction hashes
exist.

## Never say

ERC-4337, paymaster, x402, ERC-8004, independent providers, production-ready, compliant, quantum-resistant. Points are
not a token.

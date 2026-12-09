# Rewards

Retrieval date: 7 December 2026. Rule version: `slp-rules-2026-12-07` (`RULE_VERSION` in `@settlark/core`).

Points are rows in `points_ledger`. They are not a token and they are not cash. The leaderboard counts `status = credited` only.

## Seasons

The web seed, which the worker also inserts if missing, is:

| Id | Name | Ledger | Window |
|---|---|---|---|
| `00000000-0000-4000-8000-000000000001` | Genesis | `aevum` | 7 Dec 2026 to 7 Mar 2027 |
| `00000000-0000-4000-8000-000000000002` | Sandbox | `sandbox` | 7 Dec 2026 to 7 Dec 2027 |

Chain id 44005 with an order ledger other than `sandbox` uses the aevum season. Any other chain, or an order with `ledger = sandbox`, uses the sandbox season. The insert selects the season with `ledger` equal to that choice and rejects a sandbox write into the aevum season.

## When a job is enqueued

The indexer enqueues one `reward` job after a `Paid` or `OrderSettled` log has 5 confirmations and the receipt still contains it. The job calls `decideAward`, `RULE_VERSION`, and `reviewDecision` from `@settlark/core`.

One payment-activation mission is chosen:

- Checkout `Paid`: `first_checkout_sale`
- Invoice `Paid`: `first_received_payment`
- `OrderSettled`: `first_payout`

`decideAward` refuses a second payment mission for the same event key. If `reviewDecision` holds (same-owner payment, repeated counterparty, referral burst, network burst, or a loop), the row is stored as `pending` and a `risk_reviews` row is opened. Pending points are not on the leaderboard. If no user is mapped yet, the job retries instead of inventing an award.

No points were issued on Aevum by this workstream. The database was not running.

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

The first invoice mission is recorded after on-chain publication is verified. Signed-in web and worker award paths serialize awards per account. Lifetime levels include credited points from both ledgers. The public leaderboard includes only credited Genesis points and opted-in aliases. `GET /api/v1/rewards` and `GET /api/v1/leaderboard` accept `limit` and `offset`. Private history responses provide `nextLedgerOffset` when another page is available.

## When a job is enqueued

The indexer enqueues one `reward` job after a `Paid` or `OrderSettled` log has 5 confirmations and the receipt still contains it. The job calls `decideAward`, `RULE_VERSION`, and `reviewDecision` from `@settlark/core`.

One payment-activation mission is chosen:

- Checkout `Paid`: `first_checkout_sale`
- Invoice `Paid`: `first_received_payment`
- `OrderSettled`: `first_payout`

`decideAward` refuses a second payment mission for the same event key. If `reviewDecision` holds (same-owner payment, repeated counterparty, referral burst, network burst, or a loop), the row is stored as `pending` and a `risk_reviews` row is opened. Pending points are not on the leaderboard. If no user is mapped yet, the job retries instead of inventing an award.

No points were issued on Aevum by this workstream. The database was not running.

## In the app (10 December 2026)

Rewards live at **`/app/rewards`** in the wallet-first app: Rewards is in the desktop sidebar and the phone tab bar, and a
points chip (credited points, amber dot when something is pending) sits in the app header and links to it. `/rewards-program`
links there; `/studio/rewards` still works.

The page shows: credited and pending points kept apart, the level and distance to the next one, the Genesis season window,
every published mission with `done / pending / open` read from the ledger, the points history, the opt-in leaderboard with
your rank, and the invite link. Missions whose rule is published but whose trigger is not wired yet (agent, API, retention)
are labelled so rather than shown as earnable. A merchant's receipt shows "+N SLP" only when the ledger holds a row for that
exact payment (matched on the Paid transaction hash); otherwise nothing is shown.

API: `GET /api/v1/rewards` (balance, level, season, missions, ledger, alias, rank), `POST /api/v1/rewards/opt-in`,
`GET /api/v1/leaderboard` (ranked, one entry per user), `GET /api/v1/referrals`.

Why it went missing: the redesign moved navigation to `/app` and Rewards was only linked from the old Studio shell. Separately,
`GET /rewards` returned raw `BigInt`s from `levelFor()`, which `Response.json` cannot serialise, so the screen answered 500.
Both are fixed and covered by `apps/web/test/rewards.integration.test.ts`.

Wallet-first accounts: a wallet-only user (no email) is mapped through its personal workspace (`organizations.owner_id`), which
is created on the first send. The worker credits the invoice's merchant side (`first_received_payment`); the rules have no
payer-side mission, so a payer earns nothing for paying. `first_issued_invoice` is now awarded when an invoice is read back
from chain as issued (web sync and worker indexer), since the wallet-first send flow no longer passes through the old studio
prepare step. Covered by `apps/worker/test/rewards.test.ts`.

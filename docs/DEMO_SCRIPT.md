# Demo script

Updated 10 December 2026 (IST). Say only what the commands show. Until an authorized Aevum deployment exists, the demo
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

## C. Wallet-first demo (live, Aevum testnet; about 3 minutes)

Two browsers: the merchant's wallet and the payer's wallet. Each wallet needs a little tQDAY; the payer needs tUSD8.

1. https://settlark.vercel.app, then **Connect wallet**. Pick the extension and sign the one message. Say: "No email,
   no password. The signature is the login, and it moves no tokens."
2. Settings: type a handle. The availability check is live. **Claim**, then sign. Do the same as the payer in the
   second browser.
3. Merchant: **New invoice**. In "Bill to", type `@payer`. The identicon and resolved address appear, and the slip on
   the right updates as you type. Add one item ≤ 0.05 tUSD8, then **Send invoice**. The wallet asks once, to publish
   the terms on Aevum. The success screen says "Invoice sent to @payer"; show Copy link / X / Telegram.
4. Payer: **Invoices → Received**, open it. Point at the card: the amount, who it is from, the note, and **You pay =
   amount + network fee**, shown before signing. SETTLARK fee is 0, and there is no network picker. Click **Pay**: one
   or two wallet confirmations (allow, then pay).
5. Wait for "Paid" and show the receipt: amount, network, and tx hash linking to explorer-test.qday.info, plus the
   reference. Merchant **Activity**: open the drawer for "@payer paid you".

Recorded run with real tx hashes: `docs/EVIDENCE.md` → "Wallet-first redesign". If a step fails live, show that
record and say it is a recording.

## Never say

ERC-4337, paymaster, x402, ERC-8004, independent providers, production-ready, compliant, quantum-resistant. Points are
not a token.

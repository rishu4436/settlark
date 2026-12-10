# Rewards live verification, 10 December 2026

Production deployment `dpl_FZSb9m42QVBnybc64Vw2boYCGt4o` from main `af1089f` (PR #5). Aevum testnet, chain 44005, amounts 0.01 tUSD8.

**Verified (live).**
- `GET /api/v1/rewards` returned 500 for both test wallets before this deploy (BigInt serialisation) and returns 200 after it.
- Invoice `SL-261210-0VYL` from `@lark_payer` (0x73C7…Aa6c) to `@lark_merchant`, 0.01 tUSD8, paid through the UI:
  - publish tx `0x1d51f44a8e5529cae363383d1d1526434e79a8a5b89bf5a2b1549c9728ced49e`
  - approve tx `0xcb68215aa7e9f2773df698211f70fc400432ece04d511aada5902d6a4f5465b1`
  - pay tx `0x2b60b0b8241075916614d945555885dea54d675dd475c7a313520c0336cc71a1`
- Ledger rows for the receiving wallet-only account (`@lark_payer`, no email): `first_issued_invoice` +50 credited (15:51 UTC, written by the new
  issue-time award) and `first_received_payment` +500 credited (15:52:43 UTC, about 9 s after the Paid tx, by the worker).
  The paying wallet got no row (no payer-side mission exists in the rules).
- The merchant receipt shows `+500 SLP` from the ledger row; `/app/rewards` shows 700 credited, nothing pending, level Builder.
- Headless Chrome: no console errors; no sideways scroll at 375 px on `/app/rewards`; points chip and Rewards nav entry present.
- `https://settlark-runtime.onrender.com/health`: worker ok, cycle 94, 0 dead jobs.

Screenshots: `docs/screenshots/rewards-*.png`.

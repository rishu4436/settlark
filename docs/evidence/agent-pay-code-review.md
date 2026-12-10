# Agent Pay candidate: local verification

Base: `f3885c1fd7751d2fef5420c6d64787d0fe4eeec5`. Scope: separate feature branch; no modifications to the deployed web app, original contracts or production data.

| Gate | Result |
| --- | --- |
| Node 22.22.0 / pnpm 9.15.4 frozen lockfile | Passed |
| Workspace TypeScript and ESLint | Passed |
| Foundry 1.5.1 / Solidity 0.8.28 / Shanghai | 55 contract cases passed, including 9 vault cases and 256 fuzz iterations on conservation |
| Existing Aevum local fork regression | 3 passed; a fork is not a live Agent Pay deployment |
| Workspace tests | 147 passed across nine workspaces, including real isolated PostgreSQL |
| Local chain + PostgreSQL + HTTP acceptance | Passed deposit, capped grant, quote, exact payment, pre-finality hold, delivery after confirmation, owner isolation, idempotency, revoke and withdrawal |
| Existing production dependency advisories | Baseline and candidate both reported 11 high, 8 moderate, zero critical; this change does not upgrade those dependencies |
| Independent runtime and provider, browser extension | Not verified; the buyer is scripted and this service is operated by SETTLARK |

The local harness and all wallet unit/fixture tests use test material. Neither local payment IDs nor sample values are mainnet or live testnet evidence. Aevum receipts, if obtained, belong in a separate evidence record.

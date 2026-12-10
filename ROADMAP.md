# SETTLARK roadmap

SETTLARK is a testnet product today. Everything below the "Shipped" section is a **plan or a target, not a promise**:
dates can move, items can change or be dropped, and none of it is a commitment to users, partners or investors.
This file does not claim any audit, partnership, funding or user numbers, because there are none to claim.

Last updated: 10 December 2026.

## 1. Shipped (hackathon, December 2026)

Live on the QDay Aevum testnet (chain 44005, tUSD8) at <https://settlark.vercel.app>.

- **Send and receive payments.** Claim an `@name`, send payer-bound private invoices, pay from your wallet, get on-chain
  receipts. Payments count as confirmed after 5 confirmations and a matching `Paid` event; interrupted payments resume.
  On-chain cancel, invoice privacy and fee estimates (see `docs/AUDIT-FIXES-2026-12-10.md`).
- **Pay links and checkout.** Share a link with an amount; the checkout contract pays the merchant directly and does not
  keep the funds.
- **Agent Pay with MCP.** An agent vault with per-payment, total and daily caps, approved recipients, an expiry, and
  freeze / revoke / withdraw by the owner. A hosted MCP endpoint (`/api/mcp`) lets an agent discover services, read its
  budget, quote and prepare a payment; the agent signs locally and the hosted MCP never holds a key.
- **Studio settlement.** Workflow escrow with signed provider quotes, per-recipient caps and atomic settlement (or refund),
  with a worker that indexes and executes. See `docs/EVIDENCE.md` for the settled testnet journeys.
- **Rewards.** SLP points (non-transferable application points, not a token), levels, missions, invite link and an
  opt-in leaderboard in the app.
- **Coming-soon previews.** Pay later (up to $500) and a crypto card are previews only; nothing is available to use.

## 2. Post-hackathon (target: December 2026 to January 2027)

- **Pay later** (up to $500 per purchase): design the terms, eligibility and risk limits before anything ships.
- **Security review.** Commission an independent review or audit of the contracts and the app. Nothing has been
  independently audited yet.
- **Hardening.** More automated tests (including live-testnet checks in CI), rate limits, monitoring and alerting,
  worker recovery, and accepting hashed API keys on `/api/v1`.
- **More stablecoins**, once they exist on the target network and can be supported safely.
- **Mobile polish.** For example, the mobile tab bar currently scrolls sideways; make navigation fit without scrolling.
- **SDK and developer docs.** A published SDK, a fuller API reference and runnable examples.
- **Agent integrations.** More MCP clients and more Agent Pay services than the two SETTLARK-operated demos.

## 3. Mainnet launch (target: February 2027)

A target, not a commitment. Mainnet would only happen if the following are done first:

- A completed independent security review, with findings fixed or documented.
- Contracts deployed from audited source with verified code, and a key-management and upgrade/pause plan.
- A confirmed production network and stablecoin to settle on, with real-value limits and clear user-facing terms.
- Production infrastructure beyond free tiers: database backups, worker redundancy, incident response.
- Legal, compliance and terms-of-service review for the regions served.
- A staged rollout (small limits first) and a way to pause quickly.

## 4. Later (ideas, no dates)

- Pay later and the crypto card, if they pass the checks above.
- Recurring and subscription payments, payroll and batch payouts in the main app.
- A marketplace of independent Agent Pay services instead of SETTLARK-operated demos.
- Invoice financing and richer business identity verification.
- Native mobile apps.

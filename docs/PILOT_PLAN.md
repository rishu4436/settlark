# Controlled Aevum testnet pilot

Recruitment goals are 20 genuine users and 5 independent developers. Internal test wallets, scripted purchases and team experiments belong in a separate QA cohort. This pilot uses testnet tUSD8.

| Segment | Recruit for 3–5 interviews | First task |
| --- | --- | --- |
| Freelancers and small merchants | A freelancer who bills monthly, a merchant who invoices repeat buyers, and an operator who reconciles payments | Complete a wallet sign-in, issue and collect an invoice, then share the receipt. |
| AI and API developers | A tool author, a developer running MCP locally, and a team that pays for data or API calls | Set an allowlist and cap, purchase a test service with a separate agent signer, then recover the receipt from the quote. |
| Programmable settlement users | A workflow operator, a small agency using multiple providers, and an engineer handling reconciliation | Review signed quotes, fund testnet escrow, and verify the provider and merchant split. |

Start with a supervised session and dedicated test wallets. Capture consent for recording, collect only the issue category and relevant public transaction reference, and offer a private support channel for anything wallet-related. Ask where setup stalled, whether fees and final status were clear, and how they would handle a duplicate request or delivery failure. Record observed friction separately from feature requests. Follow up after one week on repeat use.

| Metric | Definition |
| --- | --- |
| Wallet activation | Opted-in pilot participant completes wallet sign-in and opens the relevant workflow. |
| First and repeat invoice | Distinct canonical paid invoices per participant, measured within seven days of activation. |
| Agent purchase and delivery ratio | Canonical paid quotes per developer and delivered quotes divided by paid quotes. Count a recovery on its original quote. |
| Settlement latency | Median and p95 from canonical funding to canonical settlement. Report the sample size. |
| Retention and support | Week-two return after a completed action, plus support cases grouped by step and severity. |

Pricing hypotheses include per-delivered-result pricing and predictable workflow fees. Compare the hypothesis against provider fees, RPC and hosting costs, and support time before drawing revenue conclusions. Pay Later and cards remain deferred pending funding, risk and compliance review.

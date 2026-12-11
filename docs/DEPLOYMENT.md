# Deployment

Updated 9 December 2026 (IST). **Contracts are deployed on Aevum testnet (chain 44005) and the stack is live at https://settlark.vercel.app** (free tiers; see "Live hosting"). Never paste a private key into chat, the repo, CI logs, or client code.

## Network (verified by RPC reads, see `docs/EVIDENCE.md`)

- Chain id 44005 (`0xabe5`), RPC `https://rpc-test.qday.info`, Shanghai EVM, legacy type-0 transactions
- tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals
- Explorer `https://explorer-test.qday.info`, faucet `https://faucet.qday.info/`

## Deployed contracts (Aevum testnet, chain 44005, deployed 9 Dec 2026 ~22:32 IST)

All five transactions are in block **5297671** (deploy block; use `DEPLOY_BLOCK=5297671`). Deployer, guardian (pause
only) and merchant in the demo: `0xB55C64Ee7081a7c7E54B5D3064bA3EaFFf56f110`. Worker/escrow agent
`0x8Fb6987FDbE3FF3554E5B71E025Ae10cd0926F27`. Fee recipient `0x28F5782af5571a0cD085A323E25755a1BdBa5514`. Token:
official tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`. Machine-readable copy: `docs/evidence/deployment-aevum-44005.json`.

| Contract | Address | Deploy tx |
|---|---|---|
| SettlarkCheckout | [`0x5dB54463FE248eb218F0909591974f065f45b656`](https://explorer-test.qday.info/address/0x5dB54463FE248eb218F0909591974f065f45b656) | [`0xd0fb91670e…`](https://explorer-test.qday.info/tx/0xd0fb91670e8ccc7f1a5436375b7fd5b5e82bfc33d5c0346417ed900a61cdd7bb) |
| SettlarkWorkflowEscrow | [`0xfB2B2CE68cCC242e3F8ddc848C40063566FfBeE2`](https://explorer-test.qday.info/address/0xfB2B2CE68cCC242e3F8ddc848C40063566FfBeE2) | [`0xe5edbcc302…`](https://explorer-test.qday.info/tx/0xe5edbcc3020cd57d11892333958c2a8c14a42085eb4eead4900850f1ec6c34f6) |
| SettlarkClaimEscrow | [`0x6C69ACca1dd83abc569042781f428309900dB0ac`](https://explorer-test.qday.info/address/0x6C69ACca1dd83abc569042781f428309900dB0ac) | [`0x49519b8ffb…`](https://explorer-test.qday.info/tx/0x49519b8ffbb606fa2449efe1cb49817fcadb6c0f922537bce64e35ef1668b98e) |
| SettlarkBatchPayout | [`0x2A44c169DB427E652B5C348A1a17245AF492e77A`](https://explorer-test.qday.info/address/0x2A44c169DB427E652B5C348A1a17245AF492e77A) | [`0xcea5edd724…`](https://explorer-test.qday.info/tx/0xcea5edd7240cda2d0f62d87290af7ffd6fc1c0b11529c27b321ace30551c7cc4) |
| SettlarkSubscription | [`0x8e79Dfc21249228B414DEc6d4f557638AA046819`](https://explorer-test.qday.info/address/0x8e79Dfc21249228B414DEc6d4f557638AA046819) | [`0xa066babf0a…`](https://explorer-test.qday.info/tx/0xa066babf0ac95e945c776e0c02d9099fc307cfd5696d2c59c310f22d502c1c91) |

On-chain verification (reads, 9 Dec 2026): RPC chain id 44005; every contract has code; each `token()` returns the
official tUSD8; escrow `guardian()` is the deployer, `paused()` false, `totalLiabilities()` 0. Deployed runtime code has
the same length as the freshly built artifacts, and the byte differences are the immutable slots. Explorer **source
verification was not performed**; explorer links are constructed from the documented explorer URL and were not
checked in a browser. The guardian is a testnet-only key held by the owner; use a separate guardian address for anything
beyond testnet.

Public addresses for env files:

```
CHECKOUT_ADDRESS=0x5dB54463FE248eb218F0909591974f065f45b656
ESCROW_ADDRESS=0xfB2B2CE68cCC242e3F8ddc848C40063566FfBeE2
CLAIM_ESCROW_ADDRESS=0x6C69ACca1dd83abc569042781f428309900dB0ac
BATCH_PAYOUT_ADDRESS=0x2A44c169DB427E652B5C348A1a17245AF492e77A
SUBSCRIPTION_ADDRESS=0x8e79Dfc21249228B414DEc6d4f557638AA046819
DEPLOY_BLOCK=5297671
WORKER_ADDRESS=0x8Fb6987FDbE3FF3554E5B71E025Ae10cd0926F27
FEE_RECIPIENT_ADDRESS=0x28F5782af5571a0cD085A323E25755a1BdBa5514
```

## Live hosting (9 Dec 2026, free tiers)

| Piece | Where | Notes |
|---|---|---|
| Web app | Vercel project `settlark`, https://settlark.vercel.app | Production deployment from branch `remediation/full-build`, root `apps/web`, Node 22, region iad1. Deployment protection **off**. Next.js 15.5.29 (Vercel refuses to build 15.5.4: CVE-2025-66478). |
| Postgres | Neon project `settlark` (aws-us-east-1, free plan), database `settlark` | Web uses the pooled endpoint (`prepare: false`); worker uses the direct endpoint. Migrations 0000–0003 applied once explicitly. |
| Worker + demo providers | Render web service `settlark-runtime` (free plan, virginia), https://settlark-runtime.onrender.com | `bash tools/hosted-runtime.sh`: providers on `$PORT` mounted at `/fx-primary`, `/stats`, `/report`; worker loop alongside; `GET /health` shows providers and the worker's last cycle. Build: `npx --yes pnpm@9.15.4 install --frozen-lockfile --prod=false`. |

Host environment (values only in each host's env store, never in the repo): web has the "Web" list below with
`APP_ORIGIN=https://settlark.vercel.app`, `SETTLARK_ENV=production`, `PAYROLL_EXECUTION=false`,
`SUBSCRIPTION_EXECUTION=false`; the runtime has the "Worker" and "Providers" lists, the same `ENCRYPTION_KEY`, the
worker signer key, `PROVIDER_*_ID|SECRET` as issued by the app when the providers were registered, and
`PROVIDER_*_PRICE=30000/20000/25000` (0.2 tUSD8 demo economics).

Free-tier limitations:

- Render's free plan has no background workers, so the worker shares the providers' free **web** service. Free web
  services sleep after ~15 minutes without inbound traffic; while asleep the indexer and worker pause. The next request
  to `https://settlark-runtime.onrender.com/health` (or a provider call from the app) wakes it in up to about a minute,
  and the indexer resumes from its checkpoint. Funded orders are picked up after it wakes; nothing is lost, only delayed.
- One Render instance and the 750 free instance-hours per month are shared with the workspace's other free services.
- Neon free compute scales to zero; the first query after idle adds a short cold start.
- Vercel Hobby functions: default timeouts; readiness and plan requests stay well inside them.

## Order of operations

For the post-hackathon branch, see the [migration, incident and rollback runbook](hardening/OPERATIONS.md). Review Studio orders with an unresolved settlement submission before rolling out the new reservation accounting.

1. **Contracts** (dedicated funded *test* deployer, key only in your shell/secret store):
   ```bash
   pnpm contracts:bootstrap && pnpm contracts:build && pnpm contracts
   DEPLOYER_PRIVATE_KEY=... GUARDIAN_ADDRESS=0x... TUSD8_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483 \
     forge script contracts/script/Deploy.s.sol --root contracts --rpc-url aevum --broadcast --legacy
   ```
   The script refuses a non-official token on 44005. Record the five addresses and the deployment block. (Done for the
   current deployment; `GUARDIAN_ADDRESS` was the deployer address.)
   Demo journey: `apps/worker/scripts/testnet-journey.ts` (see `docs/EVIDENCE.md`); it needs the payer and worker keys in
   the environment and refuses to run unless the RPC reports chain 44005.
2. **Database**: managed Postgres. Run migrations once as an explicit step: `DATABASE_URL=... pnpm db:migrate`. The web API also applies pending migrations through `databaseReady()` on its first request. The Agent Pay delivery release adds `0007_agent_pay_delivery.sql`, which adds result, result hash, delivery timestamp, and delivery error columns to `agent_pay_quotes`. On Vercel, stage a production build without a domain, request `/api/health?ready=1` on that build, and confirm readiness before assigning the live domain.
3. **Web** (Next.js, e.g. Vercel): set the web env below; build `pnpm --filter @settlark/web build`.
4. **Worker** (long-running host): `pnpm --filter @settlark/worker start` with the worker env.
5. **Providers** (long-running host): `pnpm --filter @settlark/providers start`. Each provider then has to be registered
   in the app (Router -> Provider) with its public HTTPS endpoint; the app shows the attestation secret once — configure
   the same value as `PROVIDER_<ID>_SECRET` and the returned id as `PROVIDER_<ID>_ID`.
6. Smoke: `GET /api/health` (liveness) and `GET /api/health?ready=1` (must show `contracts: deployed`).

## Environment

Web: `DATABASE_URL`, `APP_ORIGIN` (https), `SETTLARK_ENV=production`, `SESSION_SECRET` (>=32 chars),
`ENCRYPTION_KEY` (>=32 chars), `CHAIN_ID=44005`, `RPC_URL`, `WORKER_ADDRESS` (public address of the worker signer, used as
escrow `agent`), `FEE_RECIPIENT_ADDRESS`, and `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_TUSD8_ADDRESS`,
`NEXT_PUBLIC_CHECKOUT_ADDRESS`, `NEXT_PUBLIC_ESCROW_ADDRESS`, `NEXT_PUBLIC_CLAIM_ESCROW_ADDRESS`,
`NEXT_PUBLIC_BATCH_PAYOUT_ADDRESS`, `NEXT_PUBLIC_SUBSCRIPTION_ADDRESS`.

Worker: `DATABASE_URL`, `CHAIN_ID`, `RPC_URL`, the five `*_ADDRESS` values (server names without `NEXT_PUBLIC_` are
accepted and must equal the public ones), `DEPLOY_BLOCK`, `ENCRYPTION_KEY` (same as web), `WORKER_SIGNER_KEY` (host
secret store only; Anvil keys are refused on 44005), `PAYROLL_EXECUTION=false`, `SUBSCRIPTION_EXECUTION=false`.

Providers: `PROVIDER_FX_PRIMARY_RECIPIENT|SECRET|ID|PRICE`, `PROVIDER_STATS_RECIPIENT|SECRET|ID|PRICE`,
`PROVIDER_REPORT_RECIPIENT|SECRET|ID|PRICE` (price optional, base units), optional `PROVIDER_FX_MODE=live`; with `PORT` set all three share one port under path prefixes.

## Owner actions required

- ~~Deployer, worker, payer, fee recipient wallets~~ provided and funded for testnet (done).
- More tUSD8 for the payer if more journeys are wanted (1.6 tUSD8 remain after two journeys; the demo order is 0.2).
- ~~Web hosting, managed Postgres and a worker/provider host~~ done on free tiers (Vercel, Neon, Render).
- Optional: an always-on worker host (paid Render instance or similar) if the demo must not sleep.
- Optional: explorer source verification of the five contracts.

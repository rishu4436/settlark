# Deployment

Updated 9 December 2026 (IST). **No Aevum deployment and no public web deployment were performed.** Both need owner
actions listed at the end. Never paste a private key into chat, the repo, CI logs, or client code.

## Network (verified by RPC reads, see `docs/EVIDENCE.md`)

- Chain id 44005 (`0xabe5`), RPC `https://rpc-test.qday.info`, Shanghai EVM, legacy type-0 transactions
- tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals
- Explorer `https://explorer-test.qday.info`, faucet `https://faucet.qday.info/`

## Order of operations

1. **Contracts** (dedicated funded *test* deployer, key only in your shell/secret store):
   ```bash
   pnpm contracts:bootstrap && pnpm contracts:build && pnpm contracts
   DEPLOYER_PRIVATE_KEY=... GUARDIAN_ADDRESS=0x... TUSD8_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483 \
     forge script contracts/script/Deploy.s.sol --root contracts --rpc-url aevum --broadcast --legacy
   ```
   The script refuses a non-official token on 44005. Record the five addresses and the deployment block.
2. **Database**: managed Postgres. Run migrations once as an explicit step: `DATABASE_URL=... pnpm db:migrate`.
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

Providers: `PROVIDER_FX_PRIMARY_RECIPIENT|SECRET|ID`, `PROVIDER_STATS_RECIPIENT|SECRET|ID`,
`PROVIDER_REPORT_RECIPIENT|SECRET|ID`, optional `PROVIDER_FX_MODE=live`.

## Owner actions required

- A dedicated test deployer wallet with tQDAY for gas (never the primary wallet).
- A worker signer wallet with tQDAY; a test payer wallet with tUSD8 for the demo journey.
- Approval and accounts for web hosting, managed Postgres and a worker/provider host.
- The secrets above, entered directly into each host's secret store.

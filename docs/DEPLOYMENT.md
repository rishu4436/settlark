# Deployment

Retrieval date: 7 December 2026.

No Aevum deployment was performed. Do not paste a private key into this environment to do one. `contracts/script/Deploy.s.sol` reads `DEPLOYER_PRIVATE_KEY` and refuses a mock token on chain id 44005. This workstream did not run it.

## Network

- Chain id: 44005
- RPC: `https://rpc-test.qday.info`
- Token: tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals
- EVM: Shanghai
- Transaction type: legacy type 0
- Explorer: `https://explorer-test.qday.info` (verification of SETTLARK source is not claimed)
- Faucet: `https://faucet.qday.info/`

Leave `CHECKOUT_ADDRESS`, `ESCROW_ADDRESS`, `CLAIM_ESCROW_ADDRESS`, `BATCH_PAYOUT_ADDRESS`, and `SUBSCRIPTION_ADDRESS` empty until a dedicated test wallet deploys them. The indexer ignores unset addresses. `DEPLOY_BLOCK` is the backfill start when set. If it is unset, the first checkpoint is the current head and history is not scanned.

## Local process

Postgres is described in `docker-compose.yml`. On 7 December 2026 Docker Desktop's engine was not running (`dockerDesktopLinuxEngine` pipe missing), so Postgres was not started and the worker was not executed against a database.

Copy `.env.example` to the environment of each process. `ENCRYPTION_KEY` must be at least 32 characters. `PAYROLL_EXECUTION` and `SUBSCRIPTION_EXECUTION` stay off unless the value is exactly `true`. `WORKER_SIGNER_KEY` must not be an Anvil public key when `CHAIN_ID` is 44005.

Demo providers:

```text
pnpm --filter @settlark/providers market
pnpm --filter @settlark/providers stats
pnpm --filter @settlark/providers report
```

They listen on 127.0.0.1 ports 8781, 8782, and 8783. Set `PROVIDER_QUOTE_SECRET` or quote routes return 500 and do not invent a signature.

The worker is `pnpm --filter @settlark/worker start`. It exits if `DATABASE_URL` is missing.

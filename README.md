# SETTLARK

Money without boundaries. A stablecoin financial operating system for the QDay Aevum testnet.

SETTLARK lets a merchant invoice or sell a multi-service digital product, fund it with test tUSD8, and settle approved providers only when a contract-enforced margin rule holds. Points, referrals and partner reporting are application records. They are not a token and they are not cash.

## What is verified

- Chain id `44005` (`0xabe5`), tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals, read from `https://rpc-test.qday.info` on 7 December 2026.
- Foundry unit tests for checkout, escrow, claims, batch payouts and subscriptions.
- A local fork test that pays and settles against the real tUSD8 bytecode. That is fork evidence, not an Aevum deployment.
- `@settlark/core` and `@settlark/agent` unit tests.

## What is not done

- No Aevum deployment. There is no authorized testnet signer in this environment.
- Docker Desktop was not running, so Postgres was not started here.
- Native ERC-4337 bundler, paymaster, x402 facilitator and ERC-8004 registry addresses were not published in the sources checked. Those integrations are unavailable, not simulated.
- The public app is not deployed. Submission and DNS changes are left to the owner.

## Local commands

```powershell
pnpm install
forge test --root contracts --match-path "test/*.t.sol" --use $env:USERPROFILE\.svm\0.8.28\solc.exe
pnpm --filter @settlark/core test
pnpm --filter @settlark/agent test
```

Copy `.env.example` to `apps/web/.env.local`. Start Postgres, then `pnpm dev`. Contract addresses stay empty until you deploy with a dedicated test wallet.

## License

MIT. See `LICENSE` and `NOTICE.md`.

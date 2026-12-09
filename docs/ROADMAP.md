# Roadmap

Retrieval date: 7 December 2026. These are next steps, not finished work.

1. Deploy the five contracts from a dedicated testnet key and fill the address env vars. Do not use an Anvil key on chain 44005. Do not claim explorer verification until the source is actually verified.
2. Run Postgres. Docker Desktop was not running here, so migrations and the worker loop are untested against a database.
3. Persist typed `orders.plan` rows. The current plan route only returns providers.
4. Re-run Foundry unit tests and the Aevum fork tests in CI. This platform pass did not run `forge`.
5. Accept hashed API keys on `/api/v1` so the SDK bearer token works. Until then, examples need a session cookie.
6. Add the `mcp_tokens` table instead of the local env triple.
7. Claw back points if a finalized log is later removed. Today the reward job refuses a removed event, but an already credited row is not reversed.
8. Publish bundler, paymaster, x402, and ERC-8004 addresses only after QDay publishes them. Do not simulate those protocols.

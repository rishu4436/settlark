# Agent Pay buyer example

This CLI is separate from the MCP process. It discovers the configured document-fingerprint service, reads the agent's vault budget, requests an idempotent quote, and checks the exact unsigned transaction against locally pinned terms. Only local Anvil can be used for the example's explicit broadcast command. No signer is needed to plan or verify a hash, and the local key never goes to SETTLARK.

1. Set up a local vault with an owner deposit and grant an independent test wallet a capped policy for the configured seller. Create the Agent Pay bearer as the owner and bind it to that agent.
2. In your private shell environment, set `SETTLARK_API_URL` and `SETTLARK_AGENT_PAY_API_KEY`. Do not paste the scoped bearer into MCP messages, source, or screenshots.
3. Pin `AGENT_PAY_CHAIN_ID`, `AGENT_PAY_TOKEN`, `AGENT_PAY_VAULT`, `AGENT_PAY_OWNER`, `AGENT_PAY_AGENT`, and `AGENT_PAY_RECIPIENT` from your reviewed deployment. Set `AGENT_PAY_MAX_BASE_UNITS` (one tUSD8 is 1000000 base units), `AGENT_PAY_INPUT_FILE` to a non-sensitive UTF-8 text file of at most 4096 bytes, and `AGENT_PAY_IDEMPOTENCY_KEY` to a persistent 8–80 character identifier for that exact request.
4. Run `pnpm --filter @settlark/mcp exec node --import tsx ../../examples/agent-pay-buyer.mjs plan`. This allocates/prepares a quote but does not sign or broadcast.
5. To actually pay in local Anvil, set `AGENT_PAY_LOCAL_RPC` to loopback HTTP and `AGENT_PAY_LOCAL_AGENT_PRIVATE_KEY` to a **disposable local-only** agent key, then replace `plan` with `broadcast-local`. The example checks and simulates the exact call before submitting it. Use automatic block production in your local chain so successor-block finality can complete. It never sends to Aevum itself.
6. If the CLI prints `broadcast` but exits before verification, save its quote ID and hash. Set `AGENT_PAY_QUOTE_ID` and `AGENT_PAY_TX_HASH` and run `verify`. Do not send another payment to retry confirmation.

The MCP process does not need or accept an agent wallet key. Its Agent Pay tools reuse the same API client and require the existing MCP user/org binding plus an independently configured `SETTLARK_API_URL`, `SETTLARK_AGENT_PAY_API_KEY` and `SETTLARK_AGENT_PAY_ORG_ID` equal to the mapped MCP organization. Run MCP against the same SETTLARK database as the API so it can confirm that the non-revoked credential belongs to the mapped user. They discover services, read budget, request quotes, prepare unsigned calls, verify externally submitted hashes, and retrieve receipts. None signs or broadcasts.

## Separately reviewed signer intent

For the restricted signer example, prepare a quote and have the owner review it against the original request and vault policy. Store the approved intent in a private local JSON file controlled by the operator. Keep the intent file and signer command out of automated agent write access.

The JSON fields are `apiOrigin`, `rpc`, `chainId`, `vaultCodeHash`, `token`, `vault`, `owner`, `agent`, `recipient`, `serviceId`, `quoteId`, `idempotencyKey`, `inputHash`, `paymentRef`, `epoch`, `expiresAt`, `amount`, `maximumAmount`, `maxGas`, and `maxFeeWei`. Use the SHA-256 hex digest of the original input for `inputHash`, and the Keccak-256 hash of the independently verified deployed vault runtime for `vaultCodeHash`. Use base-unit strings for amounts, integer strings for gas and fee caps, and an ISO timestamp for the quote expiry. Each intent permits one quote.

Set `AGENT_PAY_INTENT_FILE` to that file, `AGENT_PAY_AGENT_KEY_FILE` to an operator-only test agent key file, and `SETTLARK_AGENT_PAY_API_KEY` in the local environment or secret manager. Enable `AGENT_PAY_ALLOW_AEVUM=true` only for approval to send on Aevum testnet. Run `pnpm --filter @settlark/mcp exec node --import tsx ../../examples/agent-pay-sign.mjs`.

The signer reserves the reference in its local `.settlark/agent-pay` journal and syncs the computed transaction hash before sending. Keep the journal intact during recovery. Use the original quote and the candidate hash to check confirmation. An empty journal entry means signing stopped before a hash was recorded. Confirm chain state and the original local attempt before clearing a reservation manually. If payment is confirmed and delivery is pending or failed, retry delivery on that quote.

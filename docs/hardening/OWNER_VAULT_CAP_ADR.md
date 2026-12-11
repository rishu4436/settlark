# ADR · Owner-wide Agent Pay exposure

Status is proposed. The deployed immutable vault applies limits per agent and policy epoch. Grants draw from the same owner balance. An active grant can still spend within its permission even after API credential revocation. The vault does not enumerate every grant for an owner, so the app cannot infer exact aggregate exposure from a list of API credentials.

A future vault could require an owner-wide configurable cap and reserve each active grant's remaining aggregate budget against that cap. Grant creation and reauthorizations would lock capacity before increasing exposure. Revoked and expired policies would release unused capacity. A payment would reduce both the agent reservation and the remaining owner-wide budget in the same state transition.

The design must preserve exact token accounting, aggregate reservations bounded by the owner cap, per-agent daily and lifetime limits, owner-only withdrawal, and reference uniqueness across epochs. Tests should cover competing grants and payments, cap reduction, expiry, freeze/revoke, withdrawal of unreserved funds, and a compromised agent acting without the API. An indexer can improve exposure displays but should report incomplete coverage until it has scanned from the vault deployment block and verified active policy state against the canonical chain.

A future contract would require a new address, source verification and a dedicated audit. Existing funds remain in the original vault until the owner withdraws. A deposit into a new vault should require a separate explicit owner action. Old receipts stay bound to their original chain and vault.

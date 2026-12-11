# Testnet operations and incident response

Production currently uses a Vercel web application, Neon Postgres, and a Render worker beside the demo providers. Render free instances can sleep when idle. Review quotas, backup retention and RPC limits with each provider before the pilot. A separate web liveness check cannot establish worker or provider health.

Suggested pilot alerts require calibration on isolated staging. Alert on no completed worker cycle for five minutes during scheduled operation, an indexer lag above 20 blocks for five minutes, a funded order without progress for ten minutes, and a sustained provider or RPC error rate above 5% over 15 minutes. Track time from submitted hash to canonical confirmation, paid-to-delivered ratio, oldest pending job, expired leases, and settlement latency. Record quote, order, job and transaction identifiers where appropriate. Exclude bearer tokens, wallet keys, cookies, raw signed transactions and private request bodies from logs. For unexpected legacy REST errors, use the response `x-request-id` to locate the log entry.

| Incident | Operator response |
| --- | --- |
| Leaked Agent Pay bearer | Revoke the credential and issue a new one for the same scoped agent where needed. Review quote history and on-chain policy activity. |
| Compromised agent key | Ask the owner to freeze or revoke the affected on-chain grant, inspect already broadcast hashes and check the canonical balance before withdrawing unused funds. |
| Compromised worker or guardian key | Restrict automation while investigating. Inventory roles and in-flight intents. Verify role replacement and fund recovery procedures against the actual contracts before approving a rotation or replacement deployment. |
| RPC outage or reorg | Pause affected automatic writes and verify receipts and event blocks with an independent RPC. Preserve existing evidence and record discrepancies for review. Resume only after reconciling affected orders and pending submissions. |
| Stuck escrow | Check the on-chain order, expiry, agent authority, reserves, prepaid spend and transaction intents. Keep the off-chain reservation while settlement may still succeed. A payer may recover remaining escrow funds according to contract rules. |

Studio release order matters. Stop or drain the old worker, snapshot active orders and grants, and reconcile orders already in `SETTLEMENT_SUBMITTED` with their canonical event and existing grant spend before starting the new worker. Release code and migrations through an isolated staging environment first. Preserve finalized legacy balances and receipts. Avoid running the old and new settlement-accounting implementations concurrently.

Keep encrypted backups in the database provider and test restoration into an isolated instance with synthetic data. Compare row counts, constraints and receipt hashes, exercise migrations and settlement on Anvil, and document recovery time and recovery point. The additive migration permits app rollback with columns retained. A Studio worker rollback requires rechecking in-flight jobs and reservations to avoid charging a second time under the old accounting path.

The deployed contract evidence records runtime code and immutable configuration checks. Explorer source publication, production signing and key management, sustained worker redundancy, compliance review and independent security review are launch gates for any real-value rollout.

import type { Sql } from "./db.js";

export const AEVUM_SEASON_ID = "00000000-0000-4000-8000-000000000001";
export const SANDBOX_SEASON_ID = "00000000-0000-4000-8000-000000000002";

export async function ensureSeasons(sql: Sql): Promise<void> {
  await sql`
    insert into seasons (id, name, ledger, starts_at, ends_at)
    values
      (${AEVUM_SEASON_ID}, 'Genesis', 'aevum', '2026-12-07T00:00:00Z', '2027-03-07T00:00:00Z'),
      (${SANDBOX_SEASON_ID}, 'Sandbox', 'sandbox', '2026-12-07T00:00:00Z', '2027-12-07T00:00:00Z')
    on conflict (id) do nothing
  `;
}

export function awardLedger(chainId: number, orderLedger: string | null): "aevum" | "sandbox" {
  if (chainId !== 44005 || orderLedger === "sandbox") return "sandbox";
  return "aevum";
}

export async function openSeason(sql: Sql, ledger: "aevum" | "sandbox"): Promise<{ id: string; ledger: string }> {
  const rows = await sql<{ id: string; ledger: string }[]>`
    select id, ledger from seasons
    where ledger = ${ledger}
      and starts_at <= now()
      and ends_at > now()
    order by starts_at desc
    limit 1
  `;
  const season = rows[0];
  if (!season) throw new Error(`No open ${ledger} season`);
  if (season.ledger !== ledger) throw new Error("Season ledger mismatch");
  if (ledger === "sandbox" && season.ledger === "aevum") throw new Error("Sandbox never writes the aevum season");
  return season;
}

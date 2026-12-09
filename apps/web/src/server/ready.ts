import { getDb, migrateDb, schema } from "@settlark/db";
import { HttpError } from "./http";

let pending: Promise<void> | null = null;

export function databaseReady(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new HttpError("DATABASE_URL is not configured", 503, "database");
  if (!pending) {
    pending = migrateDb(url)
      .then(async () => {
        const database = getDb();
        await database
          .insert(schema.seasons)
          .values([
            {
              id: "00000000-0000-4000-8000-000000000001",
              name: "Genesis",
              ledger: "aevum",
              startsAt: new Date("2026-12-07T00:00:00Z"),
              endsAt: new Date("2027-03-07T00:00:00Z"),
            },
            {
              id: "00000000-0000-4000-8000-000000000002",
              name: "Sandbox",
              ledger: "sandbox",
              startsAt: new Date("2026-12-07T00:00:00Z"),
              endsAt: new Date("2027-12-07T00:00:00Z"),
            },
          ])
          .onConflictDoNothing();
      })
      .catch((error: unknown) => {
        pending = null;
        const message = error instanceof Error ? error.message : "Database migration failed";
        throw new HttpError(message, 503, "database");
      });
  }
  return pending;
}

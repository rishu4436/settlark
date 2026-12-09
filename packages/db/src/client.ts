import { existsSync } from "node:fs";
import path from "node:path";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

let singleton: { db: Database; sql: ReturnType<typeof postgres> } | null = null;

export function getDb(databaseUrl = process.env.DATABASE_URL): Database {
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  if (!singleton) {
    const sql = postgres(databaseUrl, { max: 10, prepare: false });
    singleton = { sql, db: drizzle(sql, { schema }) };
  }
  return singleton.db;
}

function migrationsFolder(): string {
  const candidates = [
    path.resolve(process.cwd(), "packages/db/migrations"),
    path.resolve(process.cwd(), "../../packages/db/migrations"),
    path.resolve(process.cwd(), "migrations"),
  ];
  const found = candidates.find((item) => existsSync(path.join(item, "meta/_journal.json")));
  if (!found) throw new Error("Migrations folder not found");
  return found;
}

export async function migrateDb(databaseUrl = process.env.DATABASE_URL, folder = migrationsFolder()): Promise<void> {
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const db = drizzle(sql, { schema });
  await migrate(db, { migrationsFolder: folder });
  await sql.end();
}

export { schema };

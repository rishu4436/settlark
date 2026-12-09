import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { migrateDb } from "./client";

/**
 * Integration-test helper: creates a throwaway database on the server named by TEST_DATABASE_URL, applies every
 * migration, and drops it afterwards. Tests call `testDatabaseAvailable()` and are skipped (visibly) without it.
 */
export function testDatabaseAvailable(): boolean {
  return Boolean(process.env.TEST_DATABASE_URL);
}

export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

export async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) throw new Error("TEST_DATABASE_URL is not set");
  const name = `settlark_it_${randomBytes(6).toString("hex")}`;
  const root = postgres(admin, { max: 1, onnotice: () => {} });
  await root.unsafe(`create database ${name}`);
  await root.end();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  await migrateDb(url.toString(), MIGRATIONS_DIR);
  return {
    url: url.toString(),
    drop: async () => {
      const r = postgres(admin, { max: 1, onnotice: () => {} });
      await r.unsafe(`drop database if exists ${name} with (force)`);
      await r.end();
    },
  };
}

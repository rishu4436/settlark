import postgres from "postgres";

export type Sql = ReturnType<typeof postgres>;

export function toJson(value: unknown): Parameters<Sql["json"]>[0] {
  return JSON.parse(JSON.stringify(value)) as Parameters<Sql["json"]>[0];
}

let singleton: Sql | null = null;

export function getSql(databaseUrl: string): Sql {
  if (!singleton) singleton = postgres(databaseUrl, { max: 8, prepare: false });
  return singleton;
}

export async function closeSql(): Promise<void> {
  if (!singleton) return;
  await singleton.end({ timeout: 5 });
  singleton = null;
}

import { getDb, schema } from "@settlark/db";
import { publicClientFor } from "@settlark/chain";
import { databaseReady } from "../../../server/ready";

export async function GET() {
  const body: Record<string, unknown> = {
    service: "settlark",
    time: new Date().toISOString(),
    chainId: Number(process.env.CHAIN_ID ?? 44005),
    database: "unknown",
    rpc: "unknown",
  };
  try {
    await databaseReady();
    const db = getDb();
    await db.select({ id: schema.seasons.id }).from(schema.seasons).limit(1);
    body.database = "ok";
  } catch {
    body.database = "unavailable";
  }
  try {
    const client = publicClientFor(Number(process.env.CHAIN_ID ?? 44005), process.env.RPC_URL);
    const block = await client.getBlockNumber();
    body.rpc = "ok";
    body.block = block.toString();
  } catch {
    body.rpc = "unavailable";
  }
  const status = body.database === "ok" && body.rpc === "ok" ? 200 : 503;
  return Response.json(body, { status });
}

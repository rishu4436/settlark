import { readFileSync } from "node:fs";
import { workerReadiness } from "./runtime-health.js";
import { createProvider, serveProvider, serveProviders, type Provider } from "./service.js";
import { fixtureFx, liveFx, marketHandler, reportHandler, statsHandler } from "./handlers.js";

/**
 * Runs the three demo providers. Secrets and payout addresses come from the environment only.
 * PROVIDER_FX_MODE=live uses the public Frankfurter API; anything else uses the labelled fixture.
 */
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function priceOverride(name: string): bigint | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw) || BigInt(raw) <= 0n) throw new Error(`${name} must be a positive integer in base units`);
  return BigInt(raw);
}

const live = process.env.PROVIDER_FX_MODE === "live";
const specs = [
  { id: "fx-primary", port: 8781, type: "market-data", schema: "fx-rates.v1", price: 300_000n, run: marketHandler(live ? liveFx : fixtureFx, live ? "live: frankfurter.app" : "fixture: deterministic snapshot") },
  { id: "stats", port: 8782, type: "statistics", schema: "stats.v1", price: 200_000n, run: statsHandler },
  { id: "report", port: 8783, type: "report", schema: "report.v1", price: 250_000n, run: reportHandler },
];
const hostedPort = process.env.PORT?.trim();
const mounts: Record<string, Provider> = {};
for (const spec of specs) {
  const upper = spec.id.toUpperCase().replace(/-/g, "_");
  const provider = createProvider({
    // Must equal the provider's registry id on the platform; quotes are bound to it.
    providerId: process.env[`PROVIDER_${upper}_ID`]?.trim() || spec.id,
    recipient: required(`PROVIDER_${upper}_RECIPIENT`) as `0x${string}`,
    secret: required(`PROVIDER_${upper}_SECRET`),
    serviceType: spec.type,
    outputSchema: spec.schema,
    // Optional per-provider price override in tUSD8 base units (6 decimals), e.g. for small demo journeys.
    price: priceOverride(`PROVIDER_${upper}_PRICE`) ?? spec.price,
    run: spec.run,
  });
  if (hostedPort) {
    mounts[spec.id] = provider;
    continue;
  }
  const { url } = await serveProvider(provider, spec.port);
  console.log(JSON.stringify({ provider: spec.id, url }));
}

/**
 * Hosted mode (PORT set, e.g. on Render): one public port, providers mounted at /fx-primary, /stats, /report.
 * GET /health also reports the co-located worker's last cycle when WORKER_STATUS_FILE is set.
 */
if (hostedPort) {
  const statusFile = process.env.WORKER_STATUS_FILE?.trim();
  const workerStatus = () => {
    if (!statusFile) return { ready: false, worker: { state: "unconfigured" } };
    try {
      return workerReadiness(JSON.parse(readFileSync(statusFile, "utf8")) as unknown);
    } catch {
      return { ready: false, worker: { state: "starting" } };
    }
  };
  const { url } = await serveProviders(mounts, Number(hostedPort), process.env.HOST?.trim() || "0.0.0.0", workerStatus);
  console.log(JSON.stringify({ providers: Object.keys(mounts), url, mode: "hosted" }));
}

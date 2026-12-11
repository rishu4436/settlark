const STALE_MS = 5 * 60_000;
const MAX_LAG = 20;

export function workerReadiness(value: unknown, now = Date.now()) {
  if (!value || typeof value !== "object") return { ready: false, worker: { state: "unknown" } };
  const status = value as Record<string, unknown>;
  const at = typeof status.at === "string" ? Date.parse(status.at) : Number.NaN;
  if (!Number.isFinite(at) || at > now + 60_000) return { ready: false, worker: { state: "unknown" } };
  const counter = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
  const indexerLag = counter(status.indexerLag);
  const state = now - at > STALE_MS ? "stale"
    : status.ok !== true || status.signerConfigured !== true || indexerLag === null || indexerLag > MAX_LAG ? "degraded"
      : "ready";
  return { ready: state === "ready", worker: {
    state, lastCycleAt: new Date(at).toISOString(), indexerLag, deadJobs: counter(status.deadJobs),
  } };
}

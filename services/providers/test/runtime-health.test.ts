import { expect, it } from "vitest";
import { workerReadiness } from "../src/runtime-health.js";

it("degrades readiness when the worker heartbeat is old, invalid or reports a fault", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const recent = { at: new Date(now - 30_000).toISOString(), ok: true, signerConfigured: true, indexerLag: 4 };
  expect(workerReadiness(recent, now)).toMatchObject({ ready: true, worker: { state: "ready" } });
  expect(workerReadiness(recent, now + 300_000)).toMatchObject({ ready: false, worker: { state: "stale" } });
  expect(workerReadiness({ ...recent, indexerLag: 21 }, now)).toMatchObject({ ready: false, worker: { state: "degraded" } });
  expect(workerReadiness({ ...recent, ok: false, indexerError: "private error" }, now)).toEqual({
    ready: false, worker: { state: "degraded", lastCycleAt: recent.at, indexerLag: 4, deadJobs: null },
  });
  expect(workerReadiness({ ...recent, at: "invalid" }, now)).toMatchObject({ ready: false, worker: { state: "unknown" } });
});

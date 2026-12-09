import { z } from "zod";

/**
 * Registry of deliverable/output schemas the platform can validate deterministically. Unknown schemas fail closed.
 * Validation proves shape and basic sanity, not the semantic truth of the content.
 */
const fxRates = z.object({
  kind: z.literal("fx-rates"),
  source: z.string().url(),
  base: z.literal("USD"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive().finite()).refine((r) => Object.keys(r).length > 0 && Object.keys(r).length <= 32),
  retrievedAt: z.string().datetime(),
  label: z.string().max(200),
});

const stats = z.object({
  kind: z.literal("stats"),
  count: z.number().int().positive().max(10_000),
  min: z.number().finite(),
  max: z.number().finite(),
  mean: z.number().finite(),
  stdev: z.number().finite().nonnegative(),
});

const report = z.object({
  kind: z.literal("report"),
  title: z.string().min(1).max(200),
  sections: z.array(z.object({ heading: z.string().min(1).max(120), body: z.string().max(4000) })).min(1).max(20),
  sources: z.array(z.string().max(300)).max(20),
  disclaimer: z.string().min(1).max(500),
});

export const OUTPUT_SCHEMAS = {
  "fx-rates.v1": fxRates,
  "stats.v1": stats,
  "report.v1": report,
} as const;

export type OutputSchemaId = keyof typeof OUTPUT_SCHEMAS;
export const MAX_OUTPUT_BYTES = 64_000;

export function isKnownOutputSchema(id: string): id is OutputSchemaId {
  return Object.prototype.hasOwnProperty.call(OUTPUT_SCHEMAS, id);
}

export function validateOutput(schemaId: string, output: unknown): { ok: true } | { ok: false; reason: string } {
  if (!isKnownOutputSchema(schemaId)) return { ok: false, reason: `unknown output schema ${schemaId}` };
  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(output));
  } catch {
    return { ok: false, reason: "output is not serialisable" };
  }
  if (size > MAX_OUTPUT_BYTES) return { ok: false, reason: "output too large" };
  const result = OUTPUT_SCHEMAS[schemaId].safeParse(output);
  if (!result.success) return { ok: false, reason: `output fails ${schemaId}: ${result.error.issues[0]?.message ?? "invalid"}` };
  if (schemaId === "stats.v1") {
    const s = output as { min: number; max: number; mean: number };
    if (!(s.min <= s.mean && s.mean <= s.max)) return { ok: false, reason: "stats are internally inconsistent" };
  }
  return { ok: true };
}

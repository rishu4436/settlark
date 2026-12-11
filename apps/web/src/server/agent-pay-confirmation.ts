import { and, eq, isNull, sql } from "drizzle-orm";
import { type Database, schema } from "@settlark/db";
import type { Hex } from "viem";

const quotes = schema.agentPayQuotes;

/** The first report is a recovery hint. Canonical verification can settle a replacement hash. */
export async function recordCandidateHash(database: Database, quoteId: string, hash: Hex): Promise<void> {
  await database.update(quotes).set({ candidateTxHash: hash, candidateSubmittedAt: sql`now()` })
    .where(and(eq(quotes.id, quoteId), isNull(quotes.verifiedAt), isNull(quotes.candidateTxHash)));
}

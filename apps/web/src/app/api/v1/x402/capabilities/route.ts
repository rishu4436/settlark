export const dynamic = "force-dynamic";

/** Read-only discovery of QDay Signet facilitator kinds. Not a settle call. */
export async function GET() {
  const retrievedAt = new Date().toISOString();
  try {
    const response = await fetch("https://signet.qday.info/supported", { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) {
      return Response.json({
        status: "BLOCKED",
        reason: `signet.qday.info/supported returned ${response.status}`,
        retrievedAt,
      }, { status: 502 });
    }
    const supported = await response.json() as unknown;
    return Response.json({
      status: "discovered",
      facilitator: "https://signet.qday.info",
      source: "https://signet.qday.info/supported",
      retrievedAt,
      nativeAevumExact: "capability listed; SETTLARK vault funds cannot be spent via EIP-3009 exact without a separate wallet",
      vaultRail: "vault_direct",
      supported,
    });
  } catch (error) {
    return Response.json({
      status: "BLOCKED",
      reason: error instanceof Error ? error.message : "facilitator unreachable",
      retrievedAt,
    }, { status: 502 });
  }
}

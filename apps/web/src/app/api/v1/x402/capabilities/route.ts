import { readBoundedText } from "../../../../../server/http";

export const dynamic = "force-dynamic";

type Kind = { x402Version: number; scheme: string; network: string };

function isKind(value: unknown): value is Kind {
  if (!value || typeof value !== "object") return false;
  const { x402Version, scheme, network } = value as Kind;
  return Number.isSafeInteger(x402Version) && typeof scheme === "string" && typeof network === "string";
}

/** Read-only discovery of QDay Signet facilitator kinds. Not a settle call. */
export async function GET() {
  const retrievedAt = new Date().toISOString();
  try {
    const response = await fetch("https://signet.qday.info/supported", { signal: AbortSignal.timeout(8_000), redirect: "error" });
    if (!response.ok) {
      return Response.json({
        status: "BLOCKED",
        reason: `signet.qday.info/supported returned ${response.status}`,
        retrievedAt,
      }, { status: 502 });
    }
    const supported = JSON.parse(await readBoundedText(response, 32 * 1024)) as { kinds?: unknown } | null;
    if (!Array.isArray(supported?.kinds) || !supported.kinds.every(isKind)) throw new Error("Invalid capability response");
    return Response.json({
      status: "discovered",
      facilitator: "https://signet.qday.info",
      source: "https://signet.qday.info/supported",
      retrievedAt,
      nativeAevumExact: supported.kinds.some(({ x402Version, scheme, network }) =>
        x402Version === 2 && scheme === "exact" && network === "eip155:44005"),
      vaultFundsSupported: false,
      vaultRail: "vault_direct",
      supported,
    });
  } catch {
    return Response.json({
      status: "BLOCKED",
      reason: "Facilitator response unavailable or invalid",
      retrievedAt,
    }, { status: 502 });
  }
}

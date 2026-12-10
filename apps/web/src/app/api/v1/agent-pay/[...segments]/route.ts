import { handleAgentPay } from "../../../../../server/agent-pay";
import { HttpError } from "../../../../../server/http";

export const dynamic = "force-dynamic";

async function dispatch(request: Request, context: { params: Promise<{ segments: string[] }> }) {
  try {
    return await handleAgentPay(request, (await context.params).segments);
  } catch (error) {
    const headers = { "cache-control": "no-store" };
    if (error instanceof HttpError) return Response.json({ error: error.message, code: error.code }, { status: error.status, headers });
    console.error("Agent Pay request failed.");
    return Response.json({ error: "Agent Pay is temporarily unavailable", code: "agent_pay_failure" }, { status: 503, headers });
  }
}

export const GET = dispatch;
export const POST = dispatch;
export const DELETE = dispatch;

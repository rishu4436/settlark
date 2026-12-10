import { handleApi } from "../../../../server/api";
import { HttpError } from "../../../../server/http";

async function dispatch(request: Request, context: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await context.params;
    return await handleApi(request, path);
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ ...(error.details ?? {}), error: error.message, code: error.code }, { status: error.status });
    const message = error instanceof Error ? error.message : "Request failed";
    console.error("api_error", message);
    return Response.json({ error: "Request failed" }, { status: 500 });
  }
}

export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
export const DELETE = dispatch;

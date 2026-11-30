// Default OAuth paths (MCP spec fallback when a client skips metadata discovery).
import { originOf } from "@/lib/ai/oauth";

export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return Response.redirect(`${originOf(request)}/oauth/authorize${new URL(request.url).search}`, 302);
}

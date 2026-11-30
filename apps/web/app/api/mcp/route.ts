// Remote MCP server: lets Claude (custom connector), ChatGPT developer mode and
// other MCP clients use the app's tools. One shareable link for everyone:
// https://<app>/api/mcp. Each person signs in with their own Fantasy Draft Labs
// account when they add it (OAuth, see lib/ai/oauth.ts) and only reaches the
// leagues, rankings and keepers they saved in the app.
// Stateless Streamable HTTP: a fresh server per request, JSON responses.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { AuthConfigError, originOf, resourceMetadataUrl, supabaseFor, unseal, type AccessToken } from "@/lib/ai/oauth";
import { registerAppTools, SERVER_INSTRUCTIONS } from "@/lib/ai/tools";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version, www-authenticate",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** 401 that tells the AI app where to send the person to sign in. */
function signInRequired(request: Request, description: string, error = "invalid_token") {
  const challenge = `Bearer resource_metadata="${resourceMetadataUrl(originOf(request))}", error="${error}", error_description="${description}"`;
  return withCors(Response.json({ error, error_description: description }, { status: 401, headers: { "www-authenticate": challenge } }));
}

async function handle(request: Request): Promise<Response> {
  let token: (AccessToken & { exp?: number }) | null;
  try {
    const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!bearer) return signInRequired(request, "Sign in to Fantasy Draft Labs to use this connector.", "invalid_request");
    token = unseal<AccessToken>("access", bearer);
  } catch (e) {
    if (e instanceof AuthConfigError) return withCors(Response.json({ error: "server_error", error_description: e.message }, { status: 500 }));
    throw e;
  }
  if (!token) return signInRequired(request, "Your sign-in expired. Sign in again.");

  const server = new McpServer({ name: "fantasy-draft-labs", version: "2.0.0" }, { instructions: SERVER_INSTRUCTIONS });
  registerAppTools(server, { supabase: supabaseFor(token.at), userId: token.uid, origin: originOf(request) });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return withCors(await transport.handleRequest(request));
  } finally {
    // Stateless: the response body is fully built (JSON mode), so close right away.
    void transport.close();
    void server.close();
  }
}

export const POST = handle;
// No server-to-client stream or sessions in stateless mode; the spec allows 405 here.
export function GET() {
  return withCors(
    Response.json({ error: "Use POST. This is an MCP endpoint: add it to Claude as a custom connector." }, { status: 405, headers: { allow: "POST, OPTIONS" } })
  );
}
export const DELETE = GET;
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

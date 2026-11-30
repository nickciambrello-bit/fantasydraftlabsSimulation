// Remote MCP server: lets Claude (custom connector), ChatGPT developer mode and
// other MCP clients use the app's tools over the web. Stateless Streamable
// HTTP: a fresh server per request, JSON responses, nothing stored.
//
// Connector link: https://<app>/api/mcp?league=<sleeper league id>&user=<sleeper username>
// Both are optional defaults; the AI can also pass a league id or team name per question.
// If MCP_ACCESS_KEY is set on the server, the link must also include &key=<that value>.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { registerAppTools, SERVER_INSTRUCTIONS, type ConnectorDefaults } from "@/lib/ai/tools";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function authorized(request: Request, url: URL): boolean {
  const key = process.env.MCP_ACCESS_KEY;
  if (!key) return true;
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return url.searchParams.get("key") === key || bearer === key;
}

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (!authorized(request, url)) {
    return withCors(Response.json({ error: "This connector link is missing its access key." }, { status: 401 }));
  }
  const defaults: ConnectorDefaults = {
    leagueId: url.searchParams.get("league")?.trim() || undefined,
    sleeperUsername: url.searchParams.get("user")?.trim() || undefined,
  };
  const server = new McpServer({ name: "fantasy-draft-labs", version: "1.0.0" }, { instructions: SERVER_INSTRUCTIONS });
  registerAppTools(server, defaults);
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
  return withCors(Response.json({ error: "Use POST. This is an MCP endpoint: add it to Claude as a custom connector." }, { status: 405, headers: { allow: "POST, OPTIONS" } }));
}
export const DELETE = GET;
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

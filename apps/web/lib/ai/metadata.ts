import { originOf } from "./oauth";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, mcp-protocol-version" };

/** RFC 8414 authorization server metadata. */
export function authServerMetadata(request: Request) {
  const o = originOf(request);
  return Response.json(
    {
      issuer: o,
      authorization_endpoint: `${o}/oauth/authorize`,
      token_endpoint: `${o}/oauth/token`,
      registration_endpoint: `${o}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      scopes_supported: ["leagues:read"],
      service_documentation: `${o}/connect-ai`,
    },
    { headers: CORS }
  );
}

/** RFC 9728 protected resource metadata for /api/mcp. */
export function resourceMetadata(request: Request) {
  const o = originOf(request);
  return Response.json(
    {
      resource: `${o}/api/mcp`,
      authorization_servers: [o],
      bearer_methods_supported: ["header"],
      scopes_supported: ["leagues:read"],
      resource_name: "Fantasy Draft Labs",
      resource_documentation: `${o}/connect-ai`,
    },
    { headers: CORS }
  );
}

export const preflight = () => new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-methods": "GET, OPTIONS" } });

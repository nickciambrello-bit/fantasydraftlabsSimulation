// Dynamic client registration (RFC 7591). The client id is the encoded
// registration itself, so nothing is stored and no secret is needed.
import { randomBytes } from "node:crypto";
import { allowedRedirect, encodeClient } from "@/lib/ai/oauth";

export const dynamic = "force-dynamic";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization" };

export async function POST(request: Request) {
  let body: { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown; scope?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_client_metadata", error_description: "Body must be JSON." }, { status: 400, headers: CORS });
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 10 || !uris.every(allowedRedirect)) {
    return Response.json({ error: "invalid_redirect_uri", error_description: "Give 1 to 10 https (or localhost) redirect_uris." }, { status: 400, headers: CORS });
  }
  const client_name = typeof body.client_name === "string" ? body.client_name.slice(0, 80) : undefined;
  const client_id = encodeClient({ redirect_uris: uris, client_name });
  // Public clients use PKCE and no secret. Apps that ask for a secret method get
  // one; it isn't checked (PKCE protects the code), which RFC 7591 allows.
  const method = typeof body.token_endpoint_auth_method === "string" ? body.token_endpoint_auth_method : "none";
  const withSecret = method === "client_secret_post" || method === "client_secret_basic";
  console.log(`[oauth] register ${client_name ?? "(no name)"} ${uris.join(" ")} auth=${method}`);
  return Response.json(
    {
      client_id,
      ...(withSecret ? { client_secret: randomBytes(24).toString("base64url"), client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(client_name ? { client_name } : {}),
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: withSecret ? method : "none",
      scope: "leagues:read",
    },
    { status: 201, headers: CORS }
  );
}

export const OPTIONS = () => new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-methods": "POST, OPTIONS" } });

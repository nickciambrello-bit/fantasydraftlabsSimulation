// Dynamic client registration (RFC 7591). The client id is the sealed
// registration itself, so nothing is stored.
import { allowedRedirect, AuthConfigError, seal } from "@/lib/ai/oauth";

export const dynamic = "force-dynamic";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization" };

export async function POST(request: Request) {
  let body: { redirect_uris?: unknown; client_name?: unknown };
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
  try {
    const client_id = seal("client", { redirect_uris: uris, client_name });
    return Response.json(
      {
        client_id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name,
        redirect_uris: uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "leagues:read",
      },
      { status: 201, headers: CORS }
    );
  } catch (e) {
    const msg = e instanceof AuthConfigError ? e.message : "Registration failed.";
    return Response.json({ error: "server_error", error_description: msg }, { status: 500, headers: CORS });
  }
}

export const OPTIONS = () => new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-methods": "POST, OPTIONS" } });

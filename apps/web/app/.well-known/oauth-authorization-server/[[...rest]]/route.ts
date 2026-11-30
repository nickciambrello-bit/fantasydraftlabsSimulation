import { authServerMetadata, preflight } from "@/lib/ai/metadata";

export const dynamic = "force-dynamic";
export const GET = (request: Request) => authServerMetadata(request);
export const OPTIONS = preflight;

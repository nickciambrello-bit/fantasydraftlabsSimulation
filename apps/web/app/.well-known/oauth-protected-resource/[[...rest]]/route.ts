import { resourceMetadata, preflight } from "@/lib/ai/metadata";

export const dynamic = "force-dynamic";
export const GET = (request: Request) => resourceMetadata(request);
export const OPTIONS = preflight;

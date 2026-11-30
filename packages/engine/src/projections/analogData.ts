// The bundled analog library (data/analogs.json, ~300 KB). Kept behind its
// own entry point, "@fantasy-labs/engine/analogs", so pages that don't
// project players don't ship it. Rebuild with `pnpm --filter
// @fantasy-labs/engine build:analogs`.
import data from "../../data/analogs.json";
import type { AnalogLibrary } from "./outlook";

export const analogLibrary = data as unknown as AnalogLibrary;

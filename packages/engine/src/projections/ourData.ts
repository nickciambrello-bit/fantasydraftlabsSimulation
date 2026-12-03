// The bundled projection file (data/our-projections.json). Kept behind its own
// entry point, "@fantasy-labs/engine/our-projections", so pages that don't use
// it don't ship it. Rebuilt by the "Projections" workflow.
import data from "../../data/our-projections.json";
import type { OurProjectionFile } from "./ours";

export const ourProjections = data as unknown as OurProjectionFile;

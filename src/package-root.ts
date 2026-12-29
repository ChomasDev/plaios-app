import { findPackageJSON } from "node:module";
import { dirname } from "node:path";

// The dev CLI runs from src while packaged installs run from dist/src.
const manifest = findPackageJSON(import.meta.url);
if (!manifest) throw new Error("Missing PLAIOS host package.json");

export const packageRoot = dirname(manifest);

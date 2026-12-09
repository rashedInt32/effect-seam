import path from "node:path"
import { fileURLToPath } from "node:url"

// The fixture compiles seam straight from ../../src and shares the repo's
// node_modules, so there is exactly one copy of next, react and effect.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

/** @type {import("next").NextConfig} */
export default {
  turbopack: { root },
  outputFileTracingRoot: root,
  experimental: { authInterrupts: true, externalDir: true },
}

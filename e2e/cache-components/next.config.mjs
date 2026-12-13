import path from "node:path"
import { fileURLToPath } from "node:url"

// Like e2e/fixture, this compiles seam straight from ../../src and shares the
// repo's node_modules. It runs with Cache Components on.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

/** @type {import("next").NextConfig} */
export default {
  cacheComponents: true,
  turbopack: { root },
  outputFileTracingRoot: root,
  experimental: { externalDir: true },
}

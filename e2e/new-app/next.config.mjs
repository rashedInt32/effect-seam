import path from "node:path"
import { fileURLToPath } from "node:url"

// Set up as create-next-app sets up a new app: Cache Components and Partial
// Prefetching on. Like the other fixtures, it compiles seam straight from
// ../../src and shares the repo's node_modules.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

/** @type {import("next").NextConfig} */
export default {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: { root },
  outputFileTracingRoot: root,
  experimental: { externalDir: true },
}

import path from "node:path"
import { fileURLToPath } from "node:url"

// Cache Components on, as in a new app: Next.js then keeps a page you leave, and
// runs its effects again when you come back. Like the other fixtures, it compiles seam straight from ../../src and shares
// the repo's node_modules.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

/** @type {import("next").NextConfig} */
export default {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: { root },
  outputFileTracingRoot: root,
  experimental: { externalDir: true },
  devIndicators: false,
}

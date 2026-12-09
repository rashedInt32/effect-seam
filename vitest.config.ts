import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const src = (file: string) => fileURLToPath(new URL(`./src/${file}`, import.meta.url))

export default defineConfig({
  resolve: {
    // The docs samples import the package by name, as a reader's app would.
    alias: [
      { find: /^effect-seam$/, replacement: src("index.ts") },
      { find: /^effect-seam\/client$/, replacement: src("client.ts") },
      { find: /^effect-seam\/testing$/, replacement: src("testing.ts") },
      { find: /^@\/(.*)$/, replacement: fileURLToPath(new URL("./docs/snippets/$1", import.meta.url)) },
    ],
  },
  test: {
    include: ["test/**/*.test.ts", "docs/snippets/**/*.test.ts"],
    environment: "node",
    setupFiles: ["test/setup-next-mocks.ts"],
  },
})

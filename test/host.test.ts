// Review R8: one module talks to Next.js. Every other module goes through it,
// so SeamTest swaps a single adapter instead of each service checking for it.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "@effect/vitest"

const SRC = join(import.meta.dirname, "..", "src")

describe("the Next.js host", () => {
  it("is the only module that imports #next/*", () => {
    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"))
    const importers = files.filter((file) => /from "#next\//.test(readFileSync(join(SRC, file), "utf8")))
    expect(importers).toEqual(["internal/host.ts"])
  })
})

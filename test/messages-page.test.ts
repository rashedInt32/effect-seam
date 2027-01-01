// SPEC D44: every message seam gives links a section that exists.
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, it } from "@effect/vitest"
import { help, TOPICS } from "../src/internal/help.ts"

const root = fileURLToPath(new URL("..", import.meta.url))
const page = readFileSync(`${root}docs/reference/messages.md`, "utf8")
const source = (readdirSync(`${root}src`, { recursive: true }) as Array<string>).filter((file) => file.endsWith(".ts") && !file.endsWith("help.ts"))
  .map((file) => [file, readFileSync(`${root}src/${file}`, "utf8")] as const)

it("has one section for each topic, and none for a message that is gone", () => {
  const sections = [...page.matchAll(/^### .+ \{#([a-z0-9-]+)\}$/gm)].map(([, id]) => id)
  expect([...sections].sort()).toEqual([...TOPICS].sort())
})

it("each topic is used", () => {
  const all = source.map(([, text]) => text).join("\n")
  expect(TOPICS.filter((topic) => !all.includes(`"${topic}"`))).toEqual([])
})

it("no message goes out without its link", () => {
  // A failure of the user's own code is shown with their code, not with a page of ours.
  const own = ["failed${where}`", "disposing an App.api mount failed", "disposing the app runtime failed", "no app is registered under the key"]
  const bare = source.flatMap(([file, text]) =>
    text.split("\n").flatMap((line, i, lines) =>
      /["`]seam: /.test(line) && !/^\s*(\*|\/\/|:? ?\{? ?readonly)/.test(line) && !/readonly "seam: /.test(line) &&
        !own.some((words) => line.includes(words)) && !lines.slice(Math.max(0, i - 2), i + 1).join("\n").includes("help(")
        ? [`${file}: ${line.trim().slice(0, 80)}`] : []))
  expect(bare).toEqual([])
})

it("puts the link on a line of its own", () => {
  expect(help("seam: x.", "disposed")).toBe("seam: x.\nMore: https://effect-seam.pages.dev/reference/messages#disposed")
})

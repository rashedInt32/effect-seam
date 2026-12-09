// Audit C1 and C2: a requirement or error mistake gives a short type error
// whose last line names the problem, where it used to blame RequestContext. TypeScript 7 has no JS API, so this runs tsc.
import { execFile } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"

const dir = fileURLToPath(new URL("./type-errors/", import.meta.url))
const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url))

interface Diagnostic {
  readonly line: number
  readonly text: string
}

const compile = () =>
  new Promise<ReadonlyArray<Diagnostic>>((resolve) => {
    execFile(process.execPath, [tsc, "-p", `${dir}tsconfig.json`, "--pretty", "false"], (_error, stdout) => {
      const out: Array<Diagnostic> = []
      for (const line of stdout.split("\n")) {
        const match = /cases\.tsx\((\d+),\d+\): error TS\d+: (.*)$/.exec(line)
        if (match !== null) out.push({ line: Number(match[1]), text: match[2]! })
        else if (out.length > 0 && line.startsWith("  ")) out[out.length - 1] = { ...out.at(-1)!, text: `${out.at(-1)!.text}\n${line}` }
      }
      resolve(out)
    })
  })

const cases = () => {
  const lines = readFileSync(`${dir}cases.tsx`, "utf8").split("\n")
  return lines.flatMap((line, i) => {
    const match = /^\/\/ expect: (.*)$/.exec(line)
    // The diagnostic lands on the case's first line, after the comment.
    return match === null ? [] : [{ line: i + 2, message: match[1]! }]
  })
}

describe("type errors", () => {
  it("name the problem on their last line, in at most four lines, and only where a case expects one", async () => {
    const diagnostics = await compile()
    const expected = cases()
    for (const { line, message } of expected) {
      const found = diagnostics.filter((d) => d.line === line)
      expect(found.map((d) => d.text).join("\n"), `line ${line}`).toContain(message)
      for (const d of found) {
        const lines = d.text.split("\n")
        expect(lines.length, d.text).toBeLessThanOrEqual(4)
        expect(lines.at(-1), d.text).toContain(message)
      }
    }
    const stray = diagnostics.filter((d) => !expected.some((e) => e.line === d.line))
    expect(stray).toEqual([])
  }, 60_000)
})

#!/usr/bin/env node
// Pack smoke test and overhead benchmark (SPEC criteria 18 and 20).
//
// Builds seam, packs it, installs the tarball into a clean Next app outside
// the repo (so nothing resolves from the repo's node_modules), then runs
// `next build` and `next start` and talks to it over fetch.
//
// The install is `--offline`: every package comes from the local npm cache,
// at the versions pinned in the repo's devDependencies.
//
//   node e2e/pack/run.mjs          clean up the temp app afterwards
//   node e2e/pack/run.mjs --keep   keep it and print its path
//   node e2e/pack/run.mjs --online install from the registry, for a machine
//                                  with a cold npm cache, such as a CI runner
import { execFileSync, spawn } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"

const repo = new URL("../..", import.meta.url).pathname
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"))
const keep = process.argv.includes("--keep")
const online = process.argv.includes("--online")
const work = mkdtempSync(join(tmpdir(), "seam-pack-"))
const app = join(work, "app")
const port = 4790 + Math.floor(Math.random() * 100)
const base = `http://127.0.0.1:${port}`
// NO_COLOR: the checks read what vitest and Next print, and a color code splits the text they look for.
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NO_COLOR: "1" }

const results = []
const check = (criterion, name, pass, detail = "") => {
  results.push({ criterion, name, pass })
  console.log(`${pass ? "PASS" : "FAIL"} [${criterion}] pack: ${name}${detail ? `  (${detail})` : ""}`)
}
const info = (text) => console.log(`INFO pack: ${text}`)
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

let server
try {
  // 1. Build and pack.
  sh("npm", ["run", "build"], repo)
  const [packed] = JSON.parse(sh("npm", ["pack", "--json", "--pack-destination", work], repo))
  const tarball = join(work, packed.filename)
  const files = packed.files.map((f) => f.path)
  info(`${packed.filename}: ${files.length} files, ${(packed.size / 1024).toFixed(1)} kB packed`)
  const required = ["dist/index.js", "dist/index.d.ts", "dist/client.js", "dist/client.d.ts", "dist/testing.js", "dist/testing.d.ts", "README.md", "skills/effect-seam/SKILL.md"]
  const missing = required.filter((f) => !files.includes(f))
  const stray = files.filter((f) => /^(test|e2e|tasks)\//.test(f))
  check("18", "tarball holds dist, README and the skill, and no tests", missing.length === 0 && stray.length === 0,
    `missing: ${missing.join(", ") || "none"}; stray: ${stray.slice(0, 3).join(", ") || "none"}`)

  // 2. Clean app, installed from the tarball.
  cpSync(join(repo, "e2e/pack/app"), app, { recursive: true })
  const dev = pkg.devDependencies
  writeFileSync(join(app, "package.json"), `${JSON.stringify({
    name: "seam-pack-app",
    private: true,
    type: "module",
    dependencies: {
      "effect-seam": `file:${tarball}`,
      effect: dev.effect,
      next: dev.next,
      react: dev.react,
      "react-dom": dev["react-dom"],
    },
    devDependencies: {
      typescript: dev.typescript,
      "@types/node": dev["@types/node"],
      "@types/react": dev["@types/react"],
      "@types/react-dom": dev["@types/react-dom"],
      vitest: dev.vitest,
    },
  }, null, 2)}\n`)
  sh("npm", ["install", ...(online ? [] : ["--offline"]), "--no-audit", "--no-fund", "--loglevel=error"], app)

  // 3. Plain Node and vitest load both entries. Users unit-test their
  //    Effects with Seam.testLayer, so this must work without a bundler.
  const nodeImport = (spec) => {
    try {
      sh("node", ["--input-type=module", "-e", `await import(${JSON.stringify(spec)})`], app)
      return "ok"
    } catch (e) {
      return String(e.stderr).split("\n").find((l) => /Error/.test(l)) ?? "failed"
    }
  }
  const clientImport = nodeImport("effect-seam/client")
  check("18", "plain Node imports effect-seam/client", clientImport === "ok", clientImport)
  const mainImport = nodeImport("effect-seam")
  check("18", "plain Node imports effect-seam", mainImport === "ok", mainImport)
  let vitestOut
  try {
    vitestOut = sh(join(app, "node_modules/.bin/vitest"), ["run"], app)
  } catch (e) {
    vitestOut = `${e.stdout}\n${e.stderr}`
  }
  const testingImport = nodeImport("effect-seam/testing")
  check("18", "plain Node imports effect-seam/testing", testingImport === "ok", testingImport)
  check("18", "vitest tests use Seam.testLayer and SeamTest from the package", /Tests\s+2 passed/.test(vitestOut),
    vitestOut.split("\n").find((l) => /Tests|Error/.test(l))?.trim() ?? "")

  // 4. next build.
  let buildOut
  try {
    buildOut = sh(join(app, "node_modules/.bin/next"), ["build"], app)
  } catch (e) {
    buildOut = `${e.stdout}\n${e.stderr}`
    check("18", "next build succeeds with the tarball", false, buildOut.split("\n").filter((l) => /error/i.test(l)).slice(0, 5).join(" | "))
    throw new Error("build failed")
  }
  check("18", "next build succeeds with the tarball", /ƒ \//.test(buildOut), "page is dynamic: it reads a header")

  // 5. next start, then the page and the client component.
  server = spawn(join(app, "node_modules/.bin/next"), ["start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: app,
    env: { ...env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let serverLog = ""
  server.stdout.on("data", (d) => (serverLog += d))
  server.stderr.on("data", (d) => (serverLog += d))
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/api/raw`)).ok) break
    } catch {}
    if (i > 120) throw new Error(`server did not start:\n${serverLog}`)
    await wait(250)
  }
  const page = await fetch(base, { headers: { "x-who": "pack" } })
  // React separates text parts with <!-- --> comments.
  const html = (await page.text()).replaceAll("<!-- -->", "")
  check("18", "a seam page serves from the installed package", page.status === 200 && /hello pack #\d+/.test(html),
    `${page.status} ${html.match(/hello [^<]*/)?.[0] ?? "no greeting"}`)
  check("18", "a client component using seam/client renders", /<output id="bump">idle<\/output>/.test(html))
  const go = await fetch(`${base}/go`, { redirect: "manual" })
  const goRoute = await fetch(`${base}/api/go`)
  check("18", "Nav works from the package in a page and a route",
    go.status === 307 && go.headers.get("location")?.endsWith("/?from=go") && goRoute.status === 404,
    `page ${go.status} ${go.headers.get("location")} route ${goRoute.status}`)

  // 6. Overhead: alternate seam and hand-wired requests, warm up, then 200 each.
  const hit = async (path) => {
    const start = performance.now()
    const response = await fetch(base + path)
    await response.arrayBuffer()
    return { http: performance.now() - start, handler: Number(response.headers.get("x-handler-ms")), ok: response.ok }
  }
  for (let i = 0; i < 50; i++) {
    await hit("/api/seam")
    await hit("/api/raw")
  }
  const seam = []
  const raw = []
  for (let i = 0; i < 200; i++) {
    seam.push(await hit("/api/seam"))
    raw.push(await hit("/api/raw"))
  }
  const allOk = [...seam, ...raw].every((r) => r.ok)
  const handlerGap = median(seam.map((r) => r.handler)) - median(raw.map((r) => r.handler))
  const httpGap = median(seam.map((r) => r.http)) - median(raw.map((r) => r.http))
  const fmt = (n) => `${n.toFixed(3)} ms`
  info(`handler median: seam ${fmt(median(seam.map((r) => r.handler)))}, hand-wired ${fmt(median(raw.map((r) => r.handler)))}`)
  info(`http median: seam ${fmt(median(seam.map((r) => r.http)))}, hand-wired ${fmt(median(raw.map((r) => r.http)))}`)
  check("20", "seam adds under 1 ms median per request (handler time, 200 requests)", allOk && handlerGap < 1, fmt(handlerGap))
  check("20", "seam adds under 1 ms median per request (over HTTP, 200 requests)", allOk && httpGap < 1, fmt(httpGap))

  const errors = serverLog.split("\n").filter((l) => /error/i.test(l))
  info(`server log error lines: ${errors.length}`)
  if (errors.length) console.log(errors.slice(0, 10).join("\n"))
} catch (e) {
  if (!results.some((r) => !r.pass)) check("18", "pack run completed", false, String(e.message ?? e).slice(0, 400))
} finally {
  server?.kill("SIGTERM")
  const failed = results.filter((r) => !r.pass)
  if (keep || failed.length) console.log(`app kept at ${app}`)
  else rmSync(work, { recursive: true, force: true })
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exitCode = failed.length ? 1 : 0
}

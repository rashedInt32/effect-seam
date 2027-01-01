// seam end-to-end harness. Drives the fixture app through real `next dev`,
// `next dev --webpack` and `next build && next start`, with fetch only.
//
// A second fixture, e2e/cache-components, runs `next build && next start`
// with `cacheComponents: true`. A third, e2e/new-app, is set up as
// create-next-app sets up a new app, and runs in production and in dev. The
// getting-started scenario copies the files that docs page shows into such an app.
// A fourth, e2e/forms, is driven by the installed Chrome. See forms.mjs.
//
// Usage: node e2e/run.mjs <all|dev|drain|webpack|prod|cache-components|new-app|getting-started|forms> [...more]
// Exit code 1 if any check fails. Numbers in [brackets] are SPEC criteria.
import { spawn } from "node:child_process"
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer, request as httpRequest } from "node:http"
import { createRequire } from "node:module"
import { join } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { driveForms } from "./forms.mjs"

const repo = new URL("..", import.meta.url).pathname
const fixture = join(repo, "e2e/fixture")
const ccFixture = join(repo, "e2e/cache-components")
const newAppFixture = join(repo, "e2e/new-app")
const formsFixture = join(repo, "e2e/forms")
const outDir = join(repo, "e2e/out")
const nextBin = join(repo, "node_modules/.bin/next")
const require = createRequire(import.meta.url)
// React's flight client patches globalThis.fetch on import; keep the native one.
const nativeFetch = globalThis.fetch
const flight = require(join(repo, "node_modules/next/dist/compiled/react-server-dom-turbopack/client.edge.js"))

mkdirSync(outDir, { recursive: true })
const results = []
const check = (scenario, criterion, name, pass, detail = "") => {
  results.push({ scenario, criterion, name, pass, detail })
  console.log(`${pass ? "PASS" : "FAIL"} [${criterion}] ${scenario}: ${name}${detail ? `  (${detail})` : ""}`)
}
const info = (scenario, text) => console.log(`INFO ${scenario}: ${text}`)

const versionFile = join(fixture, "lib/version.ts")
const setVersion = (v) => writeFileSync(versionFile, `export const VERSION = "${v}"\n`)
const pageFile = join(fixture, "app/probe/page.tsx")
const pageSource = readFileSync(pageFile, "utf8")
const apiFile = join(fixture, "lib/api.ts")
const apiSource = readFileSync(apiFile, "utf8")

// A server for the fixtures to call. It keeps each request's path and headers.
const upstream = { requests: [], url: "" }
const upstreamServer = createServer((request, response) => {
  upstream.requests.push({ path: request.url, headers: request.headers })
  response.end("from upstream")
})
await new Promise((resolve) => upstreamServer.listen(0, "localhost", resolve))
upstream.url = `http://localhost:${upstreamServer.address().port}`

class Server {
  constructor(scenario, mode, bundler = "turbopack", dir = fixture) {
    this.scenario = scenario
    this.dir = dir
    this.mode = mode
    this.bundler = bundler
    this.port = 4100 + Math.floor(Math.random() * 800)
    this.base = `http://localhost:${this.port}`
    this.logFile = join(outDir, `${scenario}.jsonl`)
    this.serverLog = join(outDir, `${scenario}.server.log`)
    rmSync(this.logFile, { force: true })
    this.env = {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      SEAM_E2E_LOG: this.logFile,
      SEAM_E2E_PORT: String(this.port),
      SEAM_E2E_UPSTREAM: upstream.url,
    }
    delete this.env.NODE_ENV
  }
  mark(label) {
    appendFileSync(this.logFile, JSON.stringify({ t: Date.now(), ev: "mark", label }) + "\n")
  }
  async build() {
    rmSync(join(this.dir, ".next"), { recursive: true, force: true })
    this.mark("build")
    const out = await run(nextBin, ["build", ...(this.bundler === "webpack" ? ["--webpack"] : [])], this.env, this.dir)
    writeFileSync(join(outDir, `${this.scenario}.build.log`), out)
    return out
  }
  async start(extraEnv = {}) {
    if (this.mode === "dev") rmSync(join(this.dir, ".next"), { recursive: true, force: true })
    const args = this.mode === "prod"
      ? ["start", "-p", String(this.port)]
      : ["dev", "-p", String(this.port), ...(this.bundler === "webpack" ? ["--webpack"] : [])]
    this.proc = spawn(nextBin, args, { cwd: this.dir, env: { ...this.env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"], detached: true })
    const sink = createWriteStream(this.serverLog)
    this.proc.stdout.pipe(sink)
    this.proc.stderr.pipe(sink)
    for (let i = 0; i < 240; i++) {
      try {
        await nativeFetch(`${this.base}/api/health`)
        this.mark("ready")
        return
      } catch (error) {
        this.lastError = error
        await wait(250)
      }
    }
    throw new Error(`${this.scenario}: server never came up (${this.lastError?.cause?.code ?? this.lastError}), see ${this.serverLog}`)
  }
  stop() {
    try {
      process.kill(-this.proc.pid, "SIGTERM")
    } catch {}
  }
  /** Sends SIGTERM and waits for the server to exit, up to `ms`. */
  async stopAndWait(ms = 15000) {
    if (this.proc.exitCode !== null || this.proc.signalCode !== null) return
    const exited = new Promise((resolve) => this.proc.once("exit", resolve))
    this.stop()
    await Promise.race([exited, wait(ms)])
  }
  events() {
    if (!existsSync(this.logFile)) return []
    return readFileSync(this.logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
  }
  serverOutput() {
    return existsSync(this.serverLog) ? readFileSync(this.serverLog, "utf8") : ""
  }
  get(path, init = {}) {
    return nativeFetch(this.base + path, { redirect: "manual", ...init })
  }
  manifest() {
    for (const p of [".next/server/server-reference-manifest.json", ".next/dev/server/server-reference-manifest.json"]) {
      const file = join(this.dir, p)
      if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"))
    }
    throw new Error("no server reference manifest yet")
  }
  actionId(exportedName, file = "probe/actions") {
    const entries = Object.entries(this.manifest().node)
    const hit = entries.find(([, v]) => v.exportedName === exportedName && String(v.filename).includes(file))
    if (!hit) throw new Error(`action ${exportedName} not in manifest`)
    return hit[0]
  }
  // Calls an action exactly like React's client: encodeReply in, flight out.
  async callAction(name, args, path = "/probe", file = `${path.slice(1)}/actions`) {
    const body = await flight.encodeReply(args)
    const response = await nativeFetch(this.base + path, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Next-Action": this.actionId(name, file),
        Accept: "text/x-component",
        ...(typeof body === "string" ? { "Content-Type": "text/plain;charset=UTF-8" } : {}),
      },
      body,
    })
    const raw = await response.clone().text()
    let value
    let error
    try {
      const root = await flight.createFromReadableStream(response.body, {
        serverConsumerManifest: { moduleMap: {}, serverModuleMap: {}, moduleLoading: { prefix: "", crossOrigin: null } },
      })
      value = await root.a
    } catch (e) {
      error = e
    }
    // A cookie write makes Next.js send the re-rendered page too, which holds
    // client references this bare decoder cannot load. Read the action's own
    // row straight from the payload in that case.
    if (value === undefined) {
      const rows = new Map()
      for (const line of raw.split("\n")) {
        const at = line.indexOf(":")
        if (at > 0) rows.set(line.slice(0, at), line.slice(at + 1))
      }
      const root = rows.has("0") ? JSON.parse(rows.get("0")) : undefined
      const ref = typeof root?.a === "string" && root.a.startsWith("$@") ? root.a.slice(2) : undefined
      const row = ref === undefined ? undefined : rows.get(ref)
      if (row !== undefined && !row.startsWith("E")) {
        try {
          value = JSON.parse(row)
          error = undefined
        } catch {}
      }
    }
    return { status: response.status, headers: response.headers, raw, value, error }
  }
  async formPost(name, fields, path = "/probe", file = `${path.slice(1)}/actions`) {
    const form = new FormData()
    form.append(`$ACTION_ID_${this.actionId(name, file)}`, "")
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    return nativeFetch(this.base + path, { method: "POST", body: form, redirect: "manual" })
  }
}

const run = (bin, args, env, cwd = fixture) =>
  new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    p.stdout.on("data", (d) => (out += d))
    p.stderr.on("data", (d) => (out += d))
    p.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(out.slice(-5000)))))
  })

// ---- event helpers ----
const waitFor = async (predicate, ms) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await predicate()) return true
    await wait(50)
  }
  return await predicate()
}

// Reads an SSE response in the background and collects each `data:` payload.
const openSse = async (url) => {
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(new Error(`no SSE headers from ${url} in 10s`)), 10_000)
  const response = await nativeFetch(url, { signal: controller.signal }).finally(() => clearTimeout(deadline))
  const messages = []
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  // "clean" once the server ended the body. A cut connection, such as a process exit, is "error".
  const state = { end: "open" }
  const done = (async () => {
    let buffer = ""
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) {
          state.end = "clean"
          return
        }
        buffer += value
        let at
        while ((at = buffer.indexOf("\n\n")) >= 0) {
          const chunk = buffer.slice(0, at)
          buffer = buffer.slice(at + 2)
          if (chunk.startsWith("data: ")) messages.push(JSON.parse(chunk.slice(6)))
        }
      }
    } catch {
      state.end = "error"
    }
  })()
  return { response, messages, close: () => controller.abort(), done, state }
}

const between = (events, from, to) => {
  const start = events.find((e) => e.ev === "mark" && e.label === from)?.t ?? 0
  const end = to ? events.find((e) => e.ev === "mark" && e.label === to)?.t ?? Infinity : Infinity
  return events.filter((e) => e.t >= start && e.t < end)
}
const aliveAtEnd = (events) => {
  const end = events.filter((e) => e.ev === "mark" && e.label === "end").at(-1)?.t ?? Date.now()
  return [...new Set(events.filter((e) => e.ev === "tick" && e.t > end - 1500).map((e) => e.rt))]
}

// One round: route, page, action (flight call), form action, route again.
const round = async (server, label) => {
  server.mark(label)
  const route = await server.get("/api/probe?src=route")
  const page = await server.get("/probe")
  const action = await server.callAction("ping", [])
  const form = await server.formPost("ping", {})
  const route2 = await server.get("/api/probe?src=route2")
  return { route: route.status, page: page.status, action: action.status, form: form.status, route2: route2.status }
}

const roundChecks = (scenario, server, label, nextLabel, version, statuses) => {
  const hits = between(server.events(), label, nextLabel).filter((e) => e.ev === "hit")
  const srcs = ["route", "page", "action", "route2"]
  const seen = srcs.map((src) => hits.find((h) => h.src === src))
  const ok = seen.every((h) => h && h.version === version) && Object.values(statuses).every((s) => s === 200)
  const detail = srcs.map((src, i) => `${src}=${seen[i]?.version ?? "none"}`).join(" ") + ` http=${JSON.stringify(statuses)}`
  return { ok, detail }
}

// ---- scenarios ----
const devScenario = async (scenario, bundler) => {
  const server = new Server(scenario, "dev", bundler)
  setVersion("v1")
  await server.start()
  try {
    const criterion = bundler === "webpack" ? "2" : "1"
    const s1 = await round(server, "r1")
    await wait(1200)
    setVersion("v2")
    await wait(2500)
    const s2 = await round(server, "r2")
    await wait(1200)
    setVersion("v3")
    await wait(2500)
    const s3 = await round(server, "r3")
    await wait(2500)
    server.mark("end")
    const events = server.events()
    const r1 = roundChecks(scenario, server, "r1", "r2", "v1", s1)
    const r2 = roundChecks(scenario, server, "r2", "r3", "v2", s2)
    const r3 = roundChecks(scenario, server, "r3", "end", "v3", s3)
    check(scenario, criterion, "every entry point serves the current code after each edit", r1.ok && r2.ok && r3.ok,
      [r1.detail, r2.detail, r3.detail].join(" | "))
    const alive = aliveAtEnd(events)
    check(scenario, criterion, "exactly one runtime alive after edits", alive.length === 1, `alive=${alive.join(",")}`)
    const route2Errors = events.filter((e) => e.ev === "hit-error")
    check(scenario, "4", "route after page never hits a disposed runtime", route2Errors.length === 0 && [s1, s2, s3].every((s) => s.route2 === 200))
    for (const [a, b] of [["r2", "r3"], ["r3", "end"]]) {
      info(scenario, `layer builds during ${a}: ${between(events, a, b).filter((e) => e.ev === "build").length}`)
    }
    // Page-only edit: how many layer builds does it cause? (informational, Q28)
    writeFileSync(pageFile, pageSource + "\n// touched by e2e\n")
    await wait(2500)
    server.mark("r4")
    await server.get("/probe")
    await server.get("/api/probe?src=route")
    await wait(1000)
    server.mark("end2")
    info(scenario, `layer builds after a page-only edit: ${between(server.events(), "r4", "end2").filter((e) => e.ev === "build").length}`)
    const bg = server.events().filter((e) => e.ev === "bg-fetch" || e.ev === "bg-fetch-error")
    check(scenario, "16", "background fetch after the first request works",
      bg.length > 0 && bg.every((e) => e.ev === "bg-fetch" && e.status === 200), `${bg.length} background fetches`)
    // A routes-only edit: the new API handler takes over and the old one is disposed.
    server.mark("api1")
    const api1 = await server.get("/v1/probe/hello")
    await wait(1200)
    writeFileSync(apiFile, apiSource + "\n// touched by e2e\n")
    await wait(2500)
    const api2 = await server.get("/v1/probe/hello")
    await wait(1000)
    server.mark("api-end")
    const apiEvents = between(server.events(), "api1", "api-end")
    const apiBuilt = apiEvents.filter((e) => e.ev === "api-build").map((e) => e.id)
    const apiDisposed = apiEvents.filter((e) => e.ev === "api-dispose").map((e) => e.id)
    const apiAlive = apiBuilt.filter((id) => !apiDisposed.includes(id))
    check(scenario, "17", "a routes-only edit disposes the old API handler",
      api1.status === 200 && api2.status === 200 && apiBuilt.length === 2 && apiAlive.length === 1 && apiAlive[0] === apiBuilt[1],
      `http=${api1.status},${api2.status} built=${apiBuilt.join(",")} disposed=${apiDisposed.join(",")}`)
  } finally {
    writeFileSync(apiFile, apiSource)
    writeFileSync(pageFile, pageSource)
    setVersion("v1")
    server.stop()
  }
}

const drainScenario = async () => {
  const scenario = "drain"
  const server = new Server(scenario, "dev")
  setVersion("v1")
  await server.start()
  try {
    await round(server, "r1")
    server.mark("r2")
    const long = server.get("/api/probe?src=long&hold=4000").then(async (r) => ({ status: r.status, body: await r.json() }))
    await wait(500)
    setVersion("v2")
    await wait(2500)
    await server.get("/api/probe?src=route")
    await server.get("/probe")
    const longResult = await long
    await wait(1500)
    server.mark("end")
    const events = server.events()
    const longHit = events.find((e) => e.ev === "hit" && e.src === "long")
    const disposeOfLong = events.find((e) => e.ev === "dispose" && e.rt === longResult.body.rt)
    check(scenario, "3", "in-flight request finishes on its old runtime",
      longResult.status === 200 && longResult.body.version === "v1", JSON.stringify(longResult))
    check(scenario, "3", "old runtime disposed only after the in-flight request finished",
      longHit !== undefined && disposeOfLong !== undefined && disposeOfLong.t >= longHit.t,
      `hit=${longHit?.t} dispose=${disposeOfLong?.t}`)
  } finally {
    setVersion("v1")
    server.stop()
  }
}

const prodScenario = async () => {
  const scenario = "prod"
  const server = new Server(scenario, "prod")
  setVersion("v1")
  const buildOut = await server.build()
  const buildEvents = server.events().filter((e) => e.ev === "build")
  const buildPids = new Set(buildEvents.map((e) => e.pid))
  check(scenario, "5", "next build builds the layer at most once per build worker",
    buildEvents.length === buildPids.size, `${buildEvents.length} builds in ${buildPids.size} workers`)
  check(scenario, "14", "a seam page that reads no request data is static", /○ \/\n/.test(buildOut) || /┌ ○ \/\s/.test(buildOut))
  check(scenario, "14", "a seam page that reads a header is dynamic", /ƒ \/probe/.test(buildOut))
  check(scenario, "14", "a seam page that awaits Seam.connection is dynamic", /ƒ \/live/.test(buildOut))
  // [25] instrumentation.ts takes over SIGTERM only when this is set.
  await server.start({ NEXT_MANUAL_SIG_HANDLE: "true" })
  try {
    // [23] The first 50 requests reach a cold server: half a page, half a
    // route, all waiting on one layer build. Each must read its own header.
    const whoIn = (html) => {
      const pre = /<pre id="probe">(.*?)<\/pre>/.exec(html)?.[1] ?? "{}"
      return JSON.parse(pre.replaceAll("&quot;", "\"").replaceAll("&amp;", "&")).who
    }
    const cold = await Promise.all(Array.from({ length: 50 }, (_, i) =>
      i % 2 === 0
        ? server.get(`/api/probe?src=cold&hold=${i % 7}`, { headers: { "x-echo": `c${i}` } })
          .then((r) => r.json()).then((body) => body.echo === `c${i}`)
        : server.get("/probe", { headers: { "x-who": `c${i}` } })
          .then((r) => r.text()).then((html) => whoIn(html) === `c${i}`)
    ).map((p) => p.catch(() => false)))
    const coldPid = server.events().find((e) => e.ev === "hit" && e.src === "cold")?.pid
    const coldBuilds = server.events().filter((e) => e.ev === "build" && e.pid === coldPid).length
    check(scenario, "23", "50 concurrent first requests read their own header while the layer builds",
      cold.every(Boolean) && coldBuilds === 1, `${cold.filter(Boolean).length}/50, builds=${coldBuilds}`)

    const serverPid = (async () => {
      await server.get("/api/probe?src=route")
      return server.events().filter((e) => e.ev === "hit").at(-1)?.pid
    })()
    const pid = await serverPid
    await server.get("/probe")
    await server.callAction("ping", [])
    await server.get("/v1/probe/hello")

    // [6] [7] navigation
    const redirect = await server.get("/nav/redirect")
    check(scenario, "6", "Nav.redirect from a page gives 307 + Location",
      redirect.status === 307 && redirect.headers.get("location") === "/", `${redirect.status} ${redirect.headers.get("location")}`)
    const missing = await server.get("/nav/missing")
    check(scenario, "6", "Nav.notFound from a page gives 404", missing.status === 404, String(missing.status))
    const caught = await server.get("/nav/caught")
    check(scenario, "6", "catchTag for another error does not swallow Nav.redirect", caught.status === 307, String(caught.status))
    const wrapped = await server.get("/nav/wrapped")
    check(scenario, "7", "Next's own redirect inside tryPromise still redirects", wrapped.status === 307, String(wrapped.status))

    // [8] params
    const good = await server.get("/items/41")
    const goodText = await good.text()
    const bad = await server.get("/items/abc")
    check(scenario, "8", "decoded param renders, bad param gives 404",
      good.status === 200 && (goodText.includes("item <!-- -->42") || goodText.includes("item 42")) && bad.status === 404,
      `good=${good.status} bad=${bad.status}`)
    check(scenario, "8", "App.fn decodes params for generateMetadata", goodText.includes("<title>Item 42</title>"),
      goodText.match(/<title>[^<]*<\/title>/)?.[0] ?? "no title")
    const loads = server.events().filter((e) => e.ev === "item-load" && e.id === 41).length
    check(scenario, "8", "Seam.cached loads once for the page and its metadata", loads === 1, `loads=${loads}`)

    // [29] encoded params
    const file = await (await server.get("/files/a%20b%C5%81%20100%25")).text()
    const names = ["page", "layout", "meta"].map((where) => file.match(new RegExp(`${where}=([^;]*);`))?.[1])
    check(scenario, "29", "a page, its layout and its metadata read the same decoded param",
      names.every((name) => name === "a bŁ 100%"), names.join(" | "))

    // [9] route failure
    const fail = await server.get("/api/fail")
    const failText = await fail.text()
    check(scenario, "9", "unhandled route failure gives 500 without internal detail",
      fail.status === 500 && !failText.includes("db-password-123"), `${fail.status} ${failText.slice(0, 40)}`)

    // [10] action errors
    const declared = await server.callAction("createJob", [{ type: "email", count: 11 }])
    check(scenario, "10", "declared action error reaches the client typed",
      declared.value?._tag === "Failure" && declared.value.error?._tag === "QueueFull" && declared.value.error.retryAfterMs === 500,
      JSON.stringify(declared.value))
    const undeclared = await server.callAction("createJob", [{ type: "email", count: 7 }])
    check(scenario, "10", "undeclared action error shows only a digest",
      undeclared.error !== undefined && !undeclared.raw.includes("secret-detail-123") && undeclared.raw.includes("digest"),
      undeclared.raw.replace(/\s+/g, " ").slice(0, 120))

    // [11] call shapes
    const data = await server.callAction("createJob", [{ type: "sms", count: 2 }])
    check(scenario, "11", "action called with data", data.value?._tag === "Success" && String(data.value.value.id).endsWith("sms-2"),
      JSON.stringify(data.value))
    const form = await server.formPost("createJob", { type: "email", count: "3" })
    const formCookie = form.headers.get("set-cookie") ?? ""
    check(scenario, "11", "action posted as a form without JavaScript", form.status === 200 && formCookie.includes("last-job=email-3"),
      `${form.status} ${formCookie}`)
    const fd = new FormData()
    fd.append("type", "email")
    fd.append("count", "4")
    const stateCall = await server.callAction("createJob", [{ _tag: "Idle" }, fd])
    check(scenario, "11", "action called with the useActionState shape",
      stateCall.value?._tag === "Success" && String(stateCall.value.value.id).endsWith("email-4"), JSON.stringify(stateCall.value))

    // [12] invalid input
    const badForm = new FormData()
    badForm.append("type", "fax")
    badForm.append("count", "two")
    const invalid = await server.callAction("createJob", [{ _tag: "Idle" }, badForm])
    const paths = invalid.value?.error?.issues?.map((i) => i.path.join(".")).sort() ?? []
    check(scenario, "12", "invalid form input returns InvalidInput with field paths",
      invalid.value?.error?._tag === "InvalidInput" && JSON.stringify(paths) === JSON.stringify(["count", "type"]), JSON.stringify(paths))

    // [6] navigation from an action
    const actionRedirect = await server.callAction("createJob", [{ type: "email", count: 9 }])
    check(scenario, "6", "Nav.redirect from an action redirects the client",
      actionRedirect.status === 303 || (actionRedirect.headers.get("x-action-redirect") ?? "").startsWith("/"),
      `${actionRedirect.status} x-action-redirect=${actionRedirect.headers.get("x-action-redirect")}`)

    // [15] cookies
    const cookieRoute = await server.get("/api/probe", { method: "POST" })
    check(scenario, "15", "setCookie in a route handler sets the cookie",
      (cookieRoute.headers.get("set-cookie") ?? "").includes("route-cookie=yes"), cookieRoute.headers.get("set-cookie") ?? "none")
    check(scenario, "15", "setCookie in an action sets the cookie", (data.headers.get("set-cookie") ?? "").includes("last-job=sms-2"),
      data.headers.get("set-cookie") ?? "none")

    // Seam.after runs once the response is sent, through #next/server.
    await server.get("/api/probe?src=after-route")
    const afterRan = (src) => server.events().some((e) => e.ev === "after" && e.src === src)
    await waitFor(() => afterRan("after-route") && afterRan("action"), 3000)
    check(scenario, "15", "Seam.after runs after a route and an action respond", afterRan("after-route") && afterRan("action"),
      `route ${afterRan("after-route")} action ${afterRan("action")}`)

    // [13] 50 concurrent requests, each reading its own header after yields and sleeps
    const echoes = await Promise.all(Array.from({ length: 50 }, (_, i) =>
      server.get(`/api/probe?src=echo&hold=${Math.floor(Math.random() * 20)}`, { headers: { "x-echo": String(i) } })
        .then((r) => r.json())
        .then((body) => body.echo === String(i))
    ))
    check(scenario, "13", "50 concurrent requests read their own header", echoes.every(Boolean),
      `${echoes.filter(Boolean).length}/50`)

    // [21] next-effect's job pipeline on seam: SSE stream, route and action submit
    const sse = await openSse(server.base + "/api/jobs/stream")
    check(scenario, "21", "job stream opens as text/event-stream",
      sse.response.status === 200 && (sse.response.headers.get("content-type") ?? "").startsWith("text/event-stream"),
      `${sse.response.status} ${sse.response.headers.get("content-type")}`)
    const posted = await server.get("/api/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "send-email" }),
    })
    const postedJob = await posted.json().catch(() => ({}))
    const submitted = await server.callAction("submitJob", [{ type: "resize-image" }], "/jobs")
    const actionJobId = submitted.value?._tag === "Success" ? submitted.value.value.id : undefined
    check(scenario, "21", "a job submits through the route and through the action",
      posted.status === 201 && typeof postedJob.id === "string" && typeof actionJobId === "string",
      `route ${posted.status} action ${JSON.stringify(submitted.value ?? submitted.error?.message)}`)
    const statusesOf = (id) => sse.messages.filter((m) => m.id === id).map((m) => m.status)
    const finished = (id) => /completed|failed/.test(statusesOf(id).at(-1) ?? "")
    await waitFor(() => finished(postedJob.id) && finished(actionJobId), 5000)
    const flows = [postedJob.id, actionJobId].map((id) => statusesOf(id).join(">"))
    check(scenario, "21", "the stream shows each job go queued, processing, then done",
      flows.every((f) => /^queued>processing>(completed|failed)$/.test(f)), flows.join(" | "))
    const badBody = await server.get("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: "{\"type\":\"fax\"}" })
    const badBodyTag = (await badBody.json().catch(() => ({})))._tag
    const badAction = await server.callAction("submitJob", [{ type: "fax" }], "/jobs")
    check(scenario, "21", "an unknown job type is refused by the route and the action",
      badBody.status === 400 && badBodyTag === "InvalidInput" &&
        badAction.value?._tag === "Failure" && badAction.value.error._tag === "InvalidInput",
      `route ${badBody.status} ${badBodyTag} action ${JSON.stringify(badAction.value)}`)
    const hugeBody = await server.get("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(2 * 1024 * 1024) })
    check(scenario, "21", "a body over the route's size cap answers 413", hugeBody.status === 413, String(hugeBody.status))
    const burst = await Promise.all(Array.from({ length: 40 }, () =>
      server.get("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: "{\"type\":\"generate-report\"}" })
        .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }))
    ))
    const accepted = burst.filter((r) => r.status === 201).length
    const refused = burst.filter((r) => r.status === 503 && r.body._tag === "QueueFull").length
    check(scenario, "21", "a full queue answers 503 QueueFull instead of growing",
      accepted > 0 && refused > 0 && accepted + refused === 40, `accepted ${accepted} refused ${refused}`)
    sse.close()
    await sse.done

    // [22] the notes feature a fresh agent wrote from the skill alone
    const json = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body })
    const noteOk = await server.get("/api/notes", json('{"text":"hello"}'))
    const noteDup = await server.get("/api/notes", json('{"text":"hello"}'))
    const noteEmpty = await server.get("/api/notes", json('{"text":""}'))
    const noteJunk = await server.get("/api/notes", json("nope"))
    const noteStatuses = [noteOk, noteDup, noteEmpty, noteJunk].map((r) => r.status).join(",")
    check(scenario, "22", "skill-written route answers 201, 409, 400, 400", noteStatuses === "201,409,400,400", noteStatuses)
    const noteForm = await server.formPost("addNote", { text: "from-form" }, "/notes")
    const notesPage = await (await server.get("/notes")).text()
    const listed = [...notesPage.matchAll(/<li class="note">([^<]*)<\/li>/g)].map((m) => m[1])
    check(scenario, "22", "skill-written action works as a plain form and the page lists both notes",
      noteForm.status === 303 && listed.join(",") === "hello,from-form", `${noteForm.status} [${listed.join(",")}]`)

    // [17] HttpApi on the app services
    const api = await server.get("/v1/probe/hello")
    const apiBody = await api.json().catch(() => ({}))
    await wait(2500)
    server.mark("end")
    const events = server.events()
    const serverBuilds = events.filter((e) => e.ev === "build" && e.pid === pid)
    check(scenario, "17", "App.api serves the HttpApi on the same runtime",
      api.status === 200 && serverBuilds.length === 1 && apiBody.rt === serverBuilds[0]?.rt, `${api.status} ${JSON.stringify(apiBody)}`)
    // [5]
    check(scenario, "5", "production server builds the app layer exactly once", serverBuilds.length === 1,
      `builds in server pid: ${serverBuilds.length}`)
    // [16]
    const bg = events.filter((e) => (e.ev === "bg-fetch" || e.ev === "bg-fetch-error") && e.pid === pid)
    check(scenario, "16", "background fetch after the first request works in production",
      bg.length > 0 && bg.every((e) => e.ev === "bg-fetch" && e.status === 200), JSON.stringify(bg.slice(0, 2)))
    const output = server.serverOutput()
    const unexpected = output.split("\n").filter((l) => /error/i.test(l) && !/secret|Secret|db-password|Unhandled failure/.test(l))
    info(scenario, `server log error lines (expected ones from /api/fail and createJob count 7 excluded): ${unexpected.length}`)
    if (unexpected.length) console.log(unexpected.slice(0, 10).join("\n"))

    // [24] Guarded page and route, SPEC D23
    const guardedRuns = () => server.events().filter((e) => e.ev === "guarded").length
    const runsBefore = guardedRuns()
    const anonPage = await server.get("/guarded")
    const anonRoute = await server.get("/api/guarded")
    const runsAfterAnon = guardedRuns()
    const asAda = { headers: { cookie: "user=ada" } }
    const adaPage = await server.get("/guarded", asAda)
    const adaHtml = await adaPage.text()
    const adaRoute = await server.get("/api/guarded", asAda)
    const adaBody = await adaRoute.json().catch(() => null)
    check(scenario, "24", "a guarded page redirects without a session and renders the session's user with one",
      anonPage.status === 307 && (anonPage.headers.get("location") ?? "").endsWith("/login") &&
        adaPage.status === 200 && adaHtml.includes("<p id=\"user\">ada</p>"),
      `${anonPage.status} ${anonPage.headers.get("location")} ${adaPage.status}`)
    check(scenario, "24", "a guarded route answers 401 without a session and serves the user with one",
      anonRoute.status === 401 && adaRoute.status === 200 && adaBody?.name === "ada", `${anonRoute.status} ${adaRoute.status}`)
    check(scenario, "24", "the handler of a failed guard never runs", runsAfterAnon === runsBefore,
      `handler runs during anonymous requests: ${runsAfterAnon - runsBefore}`)
    const sessions = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      server.get("/guarded", { headers: { cookie: `user=u${i}` } })
        .then((r) => r.text())
        .then((html) => html.includes(`<p id="user">u${i}</p>`))
        .catch(() => false)
    ))
    check(scenario, "24", "20 concurrent guarded requests each see their own user", sessions.every(Boolean),
      `${sessions.filter(Boolean).length}/20`)

    // [26] Seam.cacheControl reaches the client through next start
    const cachedRoute = await server.get("/api/cached")
    const cacheHeader = cachedRoute.headers.get("cache-control")
    check(scenario, "26", "a route's Seam.cacheControl header survives next start",
      cachedRoute.status === 200 && cacheHeader === "public, max-age=60, stale-while-revalidate=86400", `${cachedRoute.status} ${cacheHeader}`)

    // [31] Effect's HttpClient reads Next's fetch cache, as fetch does
    for (const by of ["fetch", "client"]) for (let i = 0; i < 5; i++) await server.get(`/api/upstream?by=${by}`)
    const sent = (by) => upstream.requests.filter((request) => request.path === `/${by}`)
    check(scenario, "31", "five loads through HttpClient make one upstream request, as with fetch",
      sent("fetch").length === 1 && sent("client").length === 1, `fetch ${sent("fetch").length}, HttpClient ${sent("client").length}`)
    check(scenario, "31", "HttpClient still sends the upstream a traceparent", /^00-[0-9a-f]{32}-/.test(sent("client")[0]?.headers.traceparent ?? ""),
      sent("client")[0]?.headers.traceparent)

    // [37] A client that leaves stops a read, and never a write
    const leave = async (method, query = "") => {
      const client = new AbortController()
      const pending = nativeFetch(server.base + "/api/two-writes" + query, { method, signal: client.signal }).catch(() => undefined)
      const name = query === "" ? method : `${method} cookie`
      const writes = () => server.events().filter((e) => e.ev === "write" && e.method === name).length
      await waitFor(() => writes() === 1, 2000)
      client.abort()
      await pending
      await wait(700)
      return writes()
    }
    const [left, kept, cookie] = await Promise.all([leave("GET"), leave("POST"), leave("POST", "?cookie")])
    check(scenario, "37", "a client that leaves stops a GET, and a POST still makes its second write", left === 1 && kept === 2, `GET ${left} of 2, POST ${kept} of 2`)
    check(scenario, "37", "nor does a cookie between the two writes stop the POST", cookie === 2, `${cookie} of 2`)

    // [37] An upload broken off while the handler reads the body is the client's doing, not a fault
    const faults = () => server.serverOutput().split("seam: route failed").length
    const uploads = (state) => server.events().filter((e) => e.ev === "upload" && e.state === state).length
    const faultsBefore = faults()
    const half = httpRequest(server.base + "/api/two-writes", { method: "PUT", headers: { "content-type": "application/json", "content-length": "1000" } })
    half.on("error", () => {})
    half.write("{\"type\":")
    await waitFor(() => uploads("reading") === 1, 2000)
    half.destroy()
    await waitFor(() => uploads("broken") === 1, 2000)
    await wait(200)
    check(scenario, "37", "an upload that breaks off while the handler reads it is not logged as a fault",
      uploads("broken") === 1 && faults() === faultsBefore, `broken ${uploads("broken")}, faults ${faults() - faultsBefore}`)

    // [38] One errorResponse on the app answers every kind of failure, and the reporter still hears the defect alone
    const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body })
    const failures = await Promise.all([
      ["/typed"], ["/defect"], ["/nope"], ["/typed", { method: "PUT" }], ["/typed", post("{}")], ["/typed", post(JSON.stringify("x".repeat(60)))],
    ].map(async ([path, init]) => {
      const response = await nativeFetch(server.base + "/api/errors" + path, init)
      return `${response.status} ${(await response.json()).error}`
    }))
    check(scenario, "38", "errorResponse answers a typed error, a defect, a bad param, a guard, bad input and a big body",
      failures.join() === "404 No such thing,500 defect,404 notFound,401 unauthorized,400 invalidInput,413 tooLarge", failures.join())
    const moved = await nativeFetch(server.base + "/api/errors/redirect", { redirect: "manual" })
    check(scenario, "38", "errorResponse leaves a redirect alone", moved.status === 307 && moved.headers.get("location") === "/login",
      `${moved.status} ${moved.headers.get("location")}`)
    const told = server.events().filter((e) => e.ev === "error-report").map((e) => `${e.entry} ${e.route} ${e.path}`)
    const died = server.serverOutput().includes("seam: route failed: GET /api/errors/[kind]") && server.serverOutput().includes("errors route died")
    check(scenario, "41", "the defect alone is logged and reported, both with its method and route pattern",
      died && told.join() === "route /api/errors/[kind] /api/errors/defect", told.join() || "none")
    await nativeFetch(server.base + "/api/orgs/settings/settings")
    const org = server.events().filter((e) => e.ev === "error-report").at(-1)
    check(scenario, "41", "the pattern is Next's own, where the path would mislead", org?.route === "/api/orgs/[org]/settings", org?.route)

    // [33] A layer's worker that dies is logged and reported, while requests go on
    const beforeDeath = await server.get("/api/worker")
    const reportsOf = () => server.events().filter((e) => e.ev === "worker-report").map((e) => e.entry)
    await waitFor(() => reportsOf().length > 0, 2000)
    const afterDeath = await server.get("/api/worker")
    const death = server.serverOutput().split("\n").filter((line) => line.includes("seam: a background fiber failed")).length
    check(scenario, "33", "a worker that dies in a layer is logged and reported once",
      beforeDeath.status === 200 && afterDeath.status === 200 && reportsOf().join() === "background" && death === 1,
      `statuses ${beforeDeath.status} ${afterDeath.status}, reports ${reportsOf().join() || "none"}, log lines ${death}`)

    // [25] SIGTERM: instrumentation.ts calls App.dispose, the layer's finalizer runs, then the process exits.
    // An open event stream must end cleanly first, not be cut by the exit.
    const live = await openSse(server.base + "/api/jobs/stream")
    await server.stopAndWait()
    await Promise.race([live.done, wait(2000)])
    check(scenario, "25", "SIGTERM ends an open event stream cleanly before exit", live.state.end === "clean", live.state.end)
    const tail = server.events()
    const at = (predicate) => tail.findIndex(predicate)
    const sigterm = at((e) => e.ev === "sigterm")
    const disposed = at((e) => e.ev === "dispose" && e.pid === pid)
    const shutdown = at((e) => e.ev === "shutdown")
    check(scenario, "25", "SIGTERM runs the layer's finalizer through App.dispose before exit",
      sigterm >= 0 && disposed > sigterm && shutdown > disposed, `sigterm=${sigterm} dispose=${disposed} shutdown=${shutdown}`)
  } finally {
    server.stop()
  }
  await Promise.all([forkCheck("handler", "a handler"), forkCheck("service", "a service, under a timeout")])
}

// [32] A child fiber stops with its request. Next.js loads Effect once for pages
// and once for routes, and Effect turns child interruption on per copy, at the
// first fork. So each case gets a fresh server, where a page that never forks
// runs first and builds the runtime. It serves the build prodScenario made.
const forkCheck = async (from, what) => {
  const server = new Server(`prod-fork-${from}`, "prod")
  await server.start()
  try {
    const page = await server.get("/probe")
    const route = await server.get(`/api/fork?from=${from}`)
    const ticks = () => server.events().filter((e) => e.ev === "fork-tick").length
    const atResponse = ticks()
    await wait(500)
    check("prod", "32", `a fiber forked by ${what} stops when the route ends`,
      page.status === 200 && route.status === 200 && atResponse > 0 && ticks() <= atResponse + 1, `${atResponse} ticks at the response, ${ticks()} half a second later`)
  } finally {
    await server.stopAndWait()
  }
}

// [27] Cache Components: e2e/cache-components builds with cacheComponents: true.
const cacheComponentsScenario = async () => {
  const scenario = "cache-components"
  const server = new Server(scenario, "prod", "turbopack", ccFixture)
  const buildOut = await server.build()
  const prerendered = Object.keys(JSON.parse(readFileSync(join(ccFixture, ".next/prerender-manifest.json"), "utf8")).routes)
  // The build's route table marks each route ○ static, ◐ partial prerender or ƒ dynamic.
  // A route that revalidates also lists its revalidate and expire times.
  const kind = (path) => new RegExp(`([○◐ƒ]) ${path.replaceAll("/", "\\/")}(\\s|$)`, "m").exec(buildOut)?.[1] ?? "missing"
  const kinds = (...paths) => paths.map((path) => `${path} ${kind(path)}`).join(", ")
  check(scenario, "27", "a seam page that reads nothing and logs through Effect is static, with Seam.prerenderClock",
    kind("/") === "○" && prerendered.includes("/"), kinds("/"))
  check(scenario, "27", "a GET route that reads nothing is prerendered, with a tracer and without",
    kind("/api/plain") === "○" && kind("/api/traced") === "○" && prerendered.includes("/api/plain") && prerendered.includes("/api/traced"),
    kinds("/api/plain", "/api/traced"))
  check(scenario, "30", "a page is static though its service runs on the exporting tracer it was built with",
    kind("/captured") === "○" && server.events().some((e) => e.ev === "span" && e.name === "Repo.title"), kinds("/captured"))
  check(scenario, "27", "a GET route that reads a header is dynamic", kind("/api/header") === "ƒ", kinds("/api/header"))
  check(scenario, "27", "a page whose component awaits Seam.connection is a partial prerender", kind("/live") === "◐", kinds("/live"))
  await server.start()
  try {
    const nowIn = async () => /<p id="now">(\d+)/.exec(await (await server.get("/live")).text())?.[1]
    const first = await nowIn()
    await wait(20)
    const second = await nowIn()
    check(scenario, "27", "Seam.connection defers the time read to each request",
      first !== undefined && second !== undefined && first !== second, `${first} then ${second}`)
    const n = `n${Date.now()}`
    const html = await (await server.get(`/cached?n=${n}`)).text()
    await wait(300)
    const loads = server.events().filter((e) => e.ev === "cached-load" && e.n === n).length
    check(scenario, "27", "Seam.cached loads once for the page and its metadata",
      html.includes(`<title>Item ${n}</title>`) && html.includes(`<main id="item">Item ${n}`) && loads === 1, `loads=${loads}`)
    const plain = await server.get("/api/plain")
    const traced = await server.get("/api/traced")
    const cache = (response) => `${response.status} ${response.headers.get("x-nextjs-cache")}`
    check(scenario, "27", "the prerendered routes are served from the cache",
      cache(plain) === "200 HIT" && cache(traced) === "200 HIT", `plain=${cache(plain)} traced=${cache(traced)}`)
    // Each request past the 1 second revalidate starts a regeneration in the background.
    const stampOf = async () => (await (await server.get("/api/revalidating")).json()).n
    const firstStamp = await stampOf()
    let laterStamp = firstStamp
    for (let i = 0; i < 20 && laterStamp === firstStamp; i++) {
      await wait(500)
      laterStamp = await stampOf()
    }
    check(scenario, "27", "next start regenerates a traced static route without request data",
      kind("/api/revalidating") === "○" && laterStamp !== firstStamp, `${kinds("/api/revalidating")}, ${firstStamp} then ${laterStamp}`)
    // /api/bg is static, so its first run under next start is a regeneration, and that run builds the Polling layer.
    server.mark("bg")
    for (let i = 0; i < 8; i++) {
      await server.get("/api/bg")
      await wait(500)
    }
    const bg = between(server.events(), "bg", undefined)
    const count = (ev) => bg.filter((e) => e.ev === ev).length
    check(scenario, "28", "a layer's background fetch keeps working when a regeneration built the layer",
      count("bg-build") === 1 && count("bg-fetch") >= 3 && count("bg-fetch-error") === 0,
      `builds=${count("bg-build")} starts=${count("bg-fetch-start")} done=${count("bg-fetch")} errors=${count("bg-fetch-error")}`)
    const echo = await (await server.get("/api/header", { headers: { "x-echo": "cc" } })).json()
    check(scenario, "27", "the dynamic route reads each request's header", echo.echo === "cc", JSON.stringify(echo))
    const errors = server.serverOutput().split("\n").filter((line) => /error/i.test(line))
    check(scenario, "27", "the server logs no errors", errors.length === 0, errors.slice(0, 2).join(" | "))
  } finally {
    server.stop()
  }
}

// The mark `next build` puts beside a route: ○ static, ◐ partial prerender or ƒ dynamic.
const routeKind = (buildOut, path) =>
  new RegExp(`([○◐ƒ]) ${path.replaceAll("/", "\\/")}(\\s|$)`, "m").exec(buildOut)?.[1] ?? "missing"

const errorLines = (server) => server.serverOutput().split("\n").filter((line) => /error|unstable value/i.test(line))

// [30] A new app: create-next-app's defaults, and no layer that knows about them.
const newAppScenario = async () => {
  const scenario = "new-app"
  const prod = new Server(scenario, "prod", "turbopack", newAppFixture)
  let buildOut = ""
  let failure = ""
  try {
    buildOut = await prod.build()
  } catch (error) {
    failure = /Error: .*/.exec(error.message)?.[0] ?? error.message.slice(-300)
  }
  check(scenario, "30", "next build prerenders pages that log, trace and read the time", failure === "", failure)
  if (failure !== "") return
  const kinds = (...paths) => paths.map((path) => `${path} ${routeKind(buildOut, path)}`).join(", ")
  check(scenario, "30", "a page that only logs is static", routeKind(buildOut, "/log") === "○", kinds("/log"))
  check(scenario, "30", "a page that only times its logs is static", routeKind(buildOut, "/spans") === "○", kinds("/spans"))
  check(scenario, "30", "a page that reads the time is a partial prerender", routeKind(buildOut, "/time") === "◐", kinds("/time"))
  const exported = prod.events().filter((e) => e.ev === "span" && /^[0-9a-f]{32}$/.test(e.traceId)).map((e) => e.name)
  check(scenario, "30", "a page whose tracer exports spans is static, and its spans are exported",
    routeKind(buildOut, "/traced") === "○" && exported.includes("TracedPage"), `${kinds("/traced")}, spans ${[...new Set(exported)].join(", ")}`)

  // The same pages, served by next start and then by next dev.
  const serve = async (server, mode) => {
    await server.start()
    try {
      const log = await server.get("/log")
      check(scenario, "30", `${mode}: the page that only logs renders`, log.status === 200 && (await log.text()).includes("logged"), String(log.status))
      const nowIn = async () => Number(/<p id="now">(\d+)/.exec(await (await server.get("/time")).text())?.[1])
      const before = Date.now()
      const first = await nowIn()
      await wait(20)
      const second = await nowIn()
      check(scenario, "30", `${mode}: DateTime.now is the time of each request`,
        first >= before - 5 && second > first && second <= Date.now() + 5, `${first - before} ms then ${second - before} ms after the first request`)
      // A plain visit, then the three ways a <Link> prefetches with the visitor's cookies.
      const prefetches = ["2", "3", "4"].map((kind) => ({ RSC: "1", "Next-Router-Prefetch": kind }))
      const visits = await Promise.all([{}, ...prefetches].map((headers) =>
        server.get("/visitor", { redirect: "follow", headers: { cookie: "name=ada", ...headers } })))
      check(scenario, "30", `${mode}: a visit and its prefetches answer, and the visit reads the cookie and calls out`,
        visits.every((visit) => visit.status === 200) && (await visits[0].text()).includes("ada from upstream"), visits.map((visit) => visit.status).join(", "))
      await wait(300)
      const errors = errorLines(server)
      check(scenario, "30", `${mode}: the server logs no errors`, errors.length === 0, errors.slice(0, 2).join(" | "))
      // [45] Next.js writes to the message of what a page throws, and lost the error when it could not
      const said = async (kind, words) => {
        await (await server.get(`/broken/${kind}`)).text()
        return waitFor(() => server.serverOutput().includes(words), 2000)
      }
      const told = [await said("decode", 'at ["total"]'), await said("wrapped", "Error: connect ECONNREFUSED")]
      check(scenario, "45", `${mode}: the terminal says why a page failed, for a schema and for an error with a message getter`,
        told.every(Boolean) && !server.serverOutput().includes("which has only a getter"), `decode ${told[0]}, getter ${told[1]}`)
      // [46] next dev shows the user's file and line, wherever a failure happens. [47] next start tells nothing new
      const output = () => server.serverOutput().replace(/\x1b\[[0-9;]*m/g, "")
      const shop = readFileSync(join(newAppFixture, "lib/shop.ts"), "utf8").split("\n")
      const lineOf = (code) => shop.findIndex((line) => line.includes(code)) + 1
      const bodies = await Promise.all(["/broken/typed", "/api/broken/route", "/api/broken/after"].map(async (path) => (await server.get(path)).text()))
      const typed = (id) => new RegExp(`ProductNotFound: \\{ id: '${id}' \\}\\n +at Shop\\.find \\(lib/shop\\.ts:${lineOf("new ProductNotFound(")}:`)
      const seen = { page: typed("page-id"), route: typed("route-id"), after: typed("after-id"), worker: new RegExp(`restock died\\n +at .*lib/shop\\.ts:${lineOf("restock died")}:`) }
      if (mode !== "next start") {
        await waitFor(() => Object.values(seen).every((pattern) => pattern.test(output())), 3000)
        const missing = Object.entries(seen).filter(([, pattern]) => !pattern.test(output())).map(([where]) => where)
        check(scenario, "46", `${mode}: a failure in a page, a route, after work and a worker shows the user's file, line and code`,
          missing.length === 0 && output().includes("return yield* new ProductNotFound({ id })"), `missing: ${missing.join(", ") || "none"}`)
        // After an edit the bundler runs the module through eval, which gives every frame another name.
        const file = join(newAppFixture, "lib/shop.ts")
        const before = readFileSync(file, "utf8")
        try {
          const from = output().length
          writeFileSync(file, `// One more line, as a person types.\n${before}`)
          const moved = new RegExp(`ProductNotFound: \\{ id: 'route-id' \\}\\n +at Shop\\.find \\(lib/shop\\.ts:${lineOf("new ProductNotFound(") + 1}:`)
          const found = await waitFor(async () => {
            await (await server.get("/api/broken/route")).text()
            return moved.test(output().slice(from))
          }, 8000)
          check(scenario, "46", `${mode}: after an edit too, at the line it moved to`, found, output().slice(from).match(/ProductNotFound[^\n]*\n[^\n]*/)?.[0])
        } finally {
          writeFileSync(file, before)
        }
      } else {
        await waitFor(() => output().includes("seam: after failed"), 3000)
        const leaked = /ProductNotFound: \{/.test(output()) || bodies.some((body) => /(page|route|after)-id/.test(body))
        check(scenario, "47", `${mode}: a typed error's fields stay out of the log line and the response`, !leaked, `leaked ${leaked}`)
      }
    } finally {
      await server.stopAndWait()
    }
  }
  await serve(prod, "next start")
  await serve(new Server(`${scenario}-dev`, "dev", "turbopack", newAppFixture), "next dev")
  await serve(new Server(`${scenario}-webpack`, "dev", "webpack", newAppFixture), "next dev --webpack")
}

// [36] What a newcomer does: copy each file the Getting started page shows into
// a new app, at the path in its first line, and open the page.
const gettingStartedScenario = async () => {
  const scenario = "getting-started"
  const guide = readFileSync(join(repo, "docs/guide/getting-started.md"), "utf8")
  const files = [...guide.matchAll(/^<<< @\/snippets\/(\S+)/gm)].map(([, file]) => {
    const text = readFileSync(join(repo, "docs/snippets", file), "utf8")
    return { path: /^\/\/ (\S+)/.exec(text)?.[1] ?? file, text }
  })
  const pagePath = files.find((file) => /^app\/.*page\.tsx$/.test(file.path))?.path ?? ""
  const url = `/${pagePath.split("/").slice(1, -1).join("/")}`
  const rows = (html) => [...html.matchAll(/<li>(.*?)<\/li>/g)].map(([, text]) => text)

  // A new app has Cache Components on. An app from before may not.
  const app = (name, cacheComponents) => {
    const dir = join(outDir, name)
    rmSync(dir, { recursive: true, force: true })
    const write = (path, text) => {
      mkdirSync(join(dir, path, ".."), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    // e2e/out/<name> sits one level deeper than the fixtures.
    const deeper = (path) => readFileSync(join(newAppFixture, path), "utf8").replaceAll("../..", "../../..")
    const config = deeper("next.config.mjs")
    write("next.config.mjs", cacheComponents ? config : config.replace(/ {2}cacheComponents: true,\n {2}partialPrefetching: true,\n/, ""))
    write("tsconfig.json", deeper("tsconfig.json"))
    write("package.json", JSON.stringify({ name, private: true }))
    write("app/layout.tsx", readFileSync(join(newAppFixture, "app/layout.tsx"), "utf8"))
    for (const file of files) write(file.path, file.text)
    return dir
  }

  const run = async (mode, cacheComponents) => {
    const name = `getting-started-${mode}${cacheComponents ? "" : "-older"}`
    const where = `next ${mode === "prod" ? "start" : "dev"}, ${cacheComponents ? "new app" : "without Cache Components"}`
    const server = new Server(name, mode, "turbopack", app(name, cacheComponents))
    try {
      if (mode === "prod") await server.build()
    } catch (error) {
      check(scenario, "36", `${where}: the files build as shown`, false, /(Error|Module not found|Type error): .*|.*not compatible.*/.exec(error.message)?.[0] ?? error.message.slice(-300))
      return
    }
    await server.start()
    try {
      const page = await server.get(url)
      const before = rows(await page.text())
      check(scenario, "36", `${where}: the page shows rows`, page.status === 200 && before.length > 0, `${page.status}, ${before.length} rows`)
      const [action] = Object.values(server.manifest().node)
      if (action === undefined) return
      const post = await server.formPost(action.exportedName, { text: "from the form" }, url, "actions")
      const after = rows(await (await server.get(url)).text())
      check(scenario, "36", `${where}: the form adds a row`, post.status < 400 && after.length === before.length + 1 && after.includes("from the form"),
        `${post.status}, ${after.length} rows`)
      const errors = errorLines(server)
      check(scenario, "36", `${where}: the server logs no errors`, errors.length === 0, errors.slice(0, 2).join(" | "))
    } finally {
      await server.stopAndWait()
    }
  }
  await Promise.all([run("prod", true), run("prod", false), run("dev", true)])
}

// [50] to [52] useActionForm in a browser, on native, Radix and Base UI fields.
const formsScenario = async () => {
  const scenario = "forms"
  const run = async (mode, bundler, where) => {
    const server = new Server(`${scenario}-${mode}-${bundler}`, mode, bundler, formsFixture)
    if (mode === "prod") await server.build()
    await server.start()
    try {
      await driveForms(server.base, (criterion, name, pass, detail) => check(scenario, criterion, `${where}: ${name}`, pass, detail))
      // Next's dev log prints each action's arguments, and the last state is one. It also notes a page that is
      // opened with the browser's cache off, as Playwright does where it holds scripts back.
      const errors = errorLines(server).filter((line) => !/ƒ \w+\(|server caches disabled/.test(line))
      check(scenario, "50", `${where}: the server logs no errors`, errors.length === 0, errors.slice(0, 2).join(" | "))
    } finally {
      await server.stopAndWait()
    }
  }
  await run("prod", "turbopack", "next start")
  await run("prod", "webpack", "next start, webpack")
  await run("dev", "turbopack", "next dev")
}

// ---- main ----
const wanted = process.argv.slice(2)
const all = wanted.length === 0 || wanted.includes("all")
try {
  if (all || wanted.includes("dev")) await devScenario("dev", "turbopack")
  if (all || wanted.includes("drain")) await drainScenario()
  if (all || wanted.includes("webpack")) await devScenario("webpack", "webpack")
  if (all || wanted.includes("prod")) await prodScenario()
  if (all || wanted.includes("cache-components")) await cacheComponentsScenario()
  if (all || wanted.includes("new-app")) await newAppScenario()
  if (all || wanted.includes("getting-started")) await gettingStartedScenario()
  if (all || wanted.includes("forms")) await formsScenario()
} finally {
  setVersion("v1")
  writeFileSync(pageFile, pageSource)
  writeFileSync(apiFile, apiSource)
}
const failed = results.filter((r) => !r.pass)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)

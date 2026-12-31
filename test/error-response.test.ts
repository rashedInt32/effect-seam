// SPEC D36: one function turns every failed route into the app's own Response.
// It changes what the client sees, never what the log and the reporter hear.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Context, Effect, Fiber, Layer, Schema } from "effect"
import { redirect } from "next/navigation"
import * as Runtime from "../src/internal/runtime.ts"
import { Nav, Seam } from "../src/index.ts"
import { digestOf, inRequest, thrown } from "./helpers.ts"

afterEach(() => {
  vi.restoreAllMocks()
  return Runtime.resetAll()
})

class JobNotFound extends Schema.TaggedError<JobNotFound>()("JobNotFound", { message: Schema.String }) {}
class Busy extends Schema.TaggedError<Busy>()("Busy", { retryAfter: Schema.Int }) {}
class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}
class User extends Context.Service<User, { readonly name: string }>()("error-response/User") {}

/** The shape an app might use everywhere: `{ error: "..." }`. */
const appResponse: Seam.ErrorResponse = ({ reason, status, issues, error }) => {
  if (error instanceof JobNotFound) return Response.json({ error: error.message }, { status: 404 })
  if (error instanceof Busy) return Response.json({ error: "Busy" }, { status: 503, headers: { "Retry-After": String(error.retryAfter) } })
  return Response.json({ error: reason, ...(issues.length > 0 && { issues: issues.map((issue) => issue.path.join(".")) }) }, { status })
}

const setup = (errorResponse: Seam.ErrorResponse | null = appResponse) => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  const reports: Array<string> = []
  const reporter = Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) })
  return { App: Seam.make(reporter, { errorResponse: errorResponse ?? undefined }), logged, reports }
}

const post = (body?: string, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://x/api/jobs", { method: "POST", headers, ...(body !== undefined && { body }) })

const call = async (POST: (request: Request, context: { params: Promise<{}> }) => Promise<Response>, request = post(), params = {}) => {
  const response = await inRequest({}, () => POST(request, { params: Promise.resolve(params) }))
  return { status: response.status, body: await response.text(), headers: response.headers }
}

const ok = Effect.sync(() => new Response("ok"))
const json = (value: unknown) => JSON.stringify(value)

describe("errorResponse on the app", () => {
  it("answers a guard's 401 and 403, and leaves D23's guards as they are", async () => {
    const { App, reports } = setup()
    expect(await call(App.with(User, Nav.unauthorized).route(ok))).toMatchObject({ status: 401, body: json({ error: "unauthorized" }) })
    expect(await call(App.with(Nav.forbidden).route(ok))).toMatchObject({ status: 403, body: json({ error: "forbidden" }) })
    expect(reports).toEqual([])
  })

  it("answers Nav.notFound and a param that fails its schema", async () => {
    const { App } = setup()
    const missing = { status: 404, body: json({ error: "notFound" }) }
    expect(await call(App.route(Nav.notFound))).toMatchObject(missing)
    expect(await call(App.route({ params: Schema.Struct({ id: Schema.Int }) }, () => ok), post(), { id: "x" })).toMatchObject(missing)
  })

  it("answers a typed error, headers included", async () => {
    const { App } = setup()
    expect(await call(App.route(Effect.fail(new JobNotFound({ message: "No such job" }))))).toMatchObject({ status: 404, body: json({ error: "No such job" }) })
    const busy = await call(App.route(Effect.fail(new Busy({ retryAfter: 9 }))))
    expect([busy.status, busy.headers.get("retry-after")]).toEqual([503, "9"])
  })

  it("answers what seam itself refuses", async () => {
    const { App, logged, reports } = setup()
    const POST = App.route({ body: Schema.Struct({ n: Schema.Int }), maxBodySize: 20 }, () => ok)
    const Search = App.route({ searchParams: Schema.Struct({ page: Schema.Int }) }, () => ok)
    expect(await call(POST, post("{}"))).toMatchObject({ status: 400, body: json({ error: "invalidInput", issues: ["n"] }) })
    expect(await call(POST, post("{"))).toMatchObject({ status: 400, body: json({ error: "invalidInput", issues: [""] }) })
    expect(await call(Search, new Request("http://x/a?page=z"))).toMatchObject({ status: 400, body: json({ error: "invalidInput", issues: ["page"] }) })
    expect(await call(POST, post("x".repeat(30)))).toMatchObject({ status: 413, body: json({ error: "tooLarge" }) })
    expect(await call(POST, post("a", { "content-type": "text/plain" }))).toMatchObject({ status: 415, body: json({ error: "unsupportedMediaType" }) })
    const form = { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" }
    expect(await call(POST, post("n=1", form))).toMatchObject({ status: 403, body: json({ error: "crossSite" }) })
    expect([logged.mock.calls.length, reports]).toEqual([0, []])
  })

  it("answers a defect, and an app layer that fails to build", async () => {
    const { App } = setup()
    expect(await call(App.route(Effect.die(new Error("boom"))))).toMatchObject({ status: 500, body: json({ error: "defect" }) })
    const down = Layer.effect(User, Effect.die(new Error("no database")))
    const Down = Seam.make(down, { key: "down", errorResponse: appResponse })
    expect(await call(Down.route(ok))).toMatchObject({ status: 500, body: json({ error: "defect" }) })
  })

  it("gets the request and the value the handler failed or died with", async () => {
    const seen: Array<Seam.RouteError> = []
    const { App } = setup((error) => void seen.push(error))
    const boom = new Error("boom")
    const request = post()
    await call(App.route(Effect.fail(new Broken())), request)
    await call(App.route(Effect.die(boom)), request)
    // Effect makes the first failure a defect when a cleanup step dies too. It still comes first.
    await call(App.route(Effect.fail(new Broken()).pipe(Effect.ensuring(Effect.die(boom)))), request)
    expect(seen.map(({ reason, status }) => [reason, status])).toEqual([["failure", 500], ["defect", 500], ["defect", 500]])
    expect(seen.map(({ error }) => error)).toEqual([new Broken(), boom, new Broken()])
    expect(seen.every((error) => error.request === request)).toBe(true)
  })

  it("answers an interruption nobody asked for, which is a fault (D14)", async () => {
    const { App, logged, reports } = setup()
    const joined = Effect.gen(function*() {
      const fiber = yield* Effect.forkDetach(Effect.never)
      yield* Fiber.interrupt(fiber)
      return yield* Fiber.join(fiber)
    })
    expect(await call(App.route(joined))).toMatchObject({ status: 500, body: json({ error: "defect" }) })
    expect([logged.mock.calls.length, reports]).toEqual([1, ["route"]])
    const { App: Fine, reports: heard } = setup(() => new Response("fine"))
    expect((await call(Fine.route(joined))).body).toBe("fine")
    expect(heard).toEqual(["route"])
  })

  it("is not asked when a disposal cuts off a request that still waits for the layer", async () => {
    const asked = vi.fn<Seam.ErrorResponse>(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => {})
    const App = Seam.make(Layer.effect(User, Effect.never), { key: "cold", errorResponse: asked })
    const waiting = call(App.route(ok))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await App.dispose({ timeout: "10 millis" })
    expect((await waiting).status).toBe(503)
    expect(asked).not.toHaveBeenCalled()
  })

  it("is not asked about a redirect, Next's own errors, a client that left or a shutdown", async () => {
    const asked = vi.fn<Seam.ErrorResponse>(() => undefined)
    const { App } = setup(asked)
    expect((await call(App.route(Nav.redirect("/x")))).status).toBe(307)
    await thrown(() => call(App.route(Effect.sync(() => redirect("/x")))))
    const client = new AbortController()
    const GET = App.route(Effect.andThen(Effect.sync(() => client.abort()), Effect.never))
    expect((await call(GET, new Request("http://x/a", { signal: client.signal }))).status).toBe(499)
    const stuck = call(App.route(Effect.never))
    await new Promise((resolve) => setTimeout(resolve, 10))
    await App.dispose({ timeout: "10 millis" })
    expect((await stuck).status).toBe(503)
    expect(asked).not.toHaveBeenCalled()
  })
})

describe("what the log and the reporter hear", () => {
  it.each<[string, Effect.Effect<never, unknown>, number]>([
    ["a typed error answered under 500", Effect.fail(new JobNotFound({ message: "x" })), 0],
    ["a typed error answered with 500 or more", Effect.fail(new Busy({ retryAfter: 1 })), 1],
    ["a typed error seam is left to answer", Effect.fail(new Broken()), 1],
    ["a defect", Effect.die(new Error("boom")), 1],
    ["a cleanup step that died beside a typed error", Effect.fail(new JobNotFound({ message: "x" })).pipe(Effect.ensuring(Effect.die("cleanup"))), 1],
    ["a cleanup step that died beside a 404", Nav.notFound.pipe(Effect.ensuring(Effect.die("cleanup"))), 1],
  ])("%s", async (_name, failure, times) => {
    const { App, logged, reports } = setup((error) => error.error instanceof Broken ? undefined : appResponse(error))
    await call(App.route(failure))
    expect([logged.mock.calls.length, reports.length]).toEqual([times, times])
  })

  it("a defect answered under 500 is still a fault", async () => {
    const { App, logged, reports } = setup(() => new Response("fine", { status: 200 }))
    expect((await call(App.route(Effect.die("boom")))).body).toBe("fine")
    expect([logged.mock.calls.length, reports.length]).toEqual([1, 1])
  })
})

describe("errorResponse on a route", () => {
  it("wins over the app's, and undefined falls back to it, then to seam", async () => {
    const { App } = setup()
    const own: Seam.ErrorResponse = ({ reason }) => reason === "defect" ? new Response("own", { status: 500 }) : undefined
    expect((await call(App.route({ errorResponse: own }, () => Effect.die(1)))).body).toBe("own")
    expect((await call(App.route({ errorResponse: own }, () => Nav.unauthorized))).body).toBe(json({ error: "unauthorized" }))
    const { App: Plain } = setup(() => undefined)
    expect((await call(Plain.route({ errorResponse: own }, () => Nav.unauthorized))).body).toBe("Unauthorized")
  })

  const used = new Response("used")
  it.each<[string, () => unknown, string]>([
    ["throws", () => { throw new Error("mapper broke") }, "mapper broke"],
    ["returns no Response", () => ({ status: 404 }), "not a Response"],
    ["returns a promise", () => Promise.resolve(new Response()), "not a Response"],
    ["returns a Response already sent", () => used, "body"],
  ])("one that %s gives seam's 500, logged and reported", async (_name, errorResponse, words) => {
    await used.text().catch(() => "")
    const failures: ReadonlyArray<Effect.Effect<never, unknown>> = [Effect.fail(new Broken()), Effect.die("boom"), Nav.unauthorized]
    for (const failure of failures) {
      const { App, logged, reports } = setup()
      const response = await call(App.route({ errorResponse: errorResponse as Seam.ErrorResponse }, () => failure))
      expect(response).toMatchObject({ status: 500, body: "Internal Server Error" })
      expect(reports).toEqual(["route"])
      expect(logged.mock.calls.flat().map(String).join("\n")).toContain(words)
      await Runtime.resetAll()
      vi.restoreAllMocks()
    }
  })
})

describe("an errorResponse that uses Next.js", () => {
  it("still gives seam's 500 when it throws beside a 404 whose cleanup died", async () => {
    const { App, logged, reports } = setup(() => { throw new Error("mapper broke") })
    expect(await call(App.route(Nav.notFound.pipe(Effect.ensuring(Effect.die("cleanup")))))).toMatchObject({ status: 500, body: "Internal Server Error" })
    expect(reports).toEqual(["route"])
    const lines = logged.mock.calls.flat().map(String).join("\n")
    expect([lines.includes("cleanup"), lines.includes("mapper broke")]).toEqual([true, true])
  })

  it("hands redirect() to Next.js, and reports no fault for a typed failure", async () => {
    const { App, logged, reports } = setup(() => redirect("/login"))
    for (const failure of [Effect.fail(new Broken()), Nav.unauthorized] as ReadonlyArray<Effect.Effect<never, unknown>>) {
      expect(digestOf(await thrown(() => call(App.route(failure))))).toContain("NEXT_REDIRECT")
    }
    expect([logged.mock.calls.length, reports]).toEqual([0, []])
    await thrown(() => call(App.route(Effect.die("boom"))))
    expect(reports).toEqual(["route"])
  })

  it("hands redirect() to Next.js whatever failed, and still reports a fault beside it", async () => {
    const cleanup = Nav.unauthorized.pipe(Effect.ensuring(Effect.die("cleanup")))
    const interrupted = Effect.gen(function*() {
      const fiber = yield* Effect.forkDetach(Effect.never)
      yield* Fiber.interrupt(fiber)
      return yield* Fiber.join(fiber)
    })
    for (const fault of [Effect.die("boom"), cleanup, interrupted] as ReadonlyArray<Effect.Effect<never, unknown>>) {
      const { App, logged, reports } = setup(() => redirect("/login"))
      expect(digestOf(await thrown(() => call(App.route(fault))))).toContain("NEXT_REDIRECT")
      expect([logged.mock.calls.length, reports]).toEqual([1, ["route"]])
      await Runtime.resetAll()
      vi.restoreAllMocks()
    }
    vi.spyOn(console, "error").mockImplementation(() => {})
    const Down = Seam.make(Layer.effect(User, Effect.die(new Error("no database"))), { key: "down", errorResponse: () => redirect("/maintenance") })
    expect(digestOf(await thrown(() => call(Down.route(ok))))).toContain("NEXT_REDIRECT")
  })

  it("keeps an interruption that is a fault in the log when it throws beside it", async () => {
    const { App, logged, reports } = setup(() => { throw new Error("mapper broke") })
    const joined = Effect.gen(function*() {
      const fiber = yield* Effect.forkDetach(Effect.never)
      yield* Fiber.interrupt(fiber)
      return yield* Fiber.join(fiber)
    })
    expect((await call(App.route(joined))).body).toBe("Internal Server Error")
    expect(reports).toEqual(["route"])
    expect(logged.mock.calls.flat().map(String).join("\n")).toMatch(/interrupt[^]*mapper broke/i)
  })

  it("is asked when the route's own fiber was interrupted from inside", async () => {
    const { App, reports } = setup()
    const self = Effect.withFiber<never>((fiber) => {
      fiber.interruptUnsafe()
      return Effect.never
    })
    expect(await call(App.route(self))).toMatchObject({ status: 500, body: json({ error: "defect" }) })
    expect(reports).toEqual(["route"])
  })

  it("sends seam's 500 when another request sent its Response first", async () => {
    const shared = new Response("shared", { status: 500 })
    const slow = Layer.succeed(Seam.ErrorReporter, { report: () => Effect.sleep("20 millis") })
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const POST = Seam.make(slow, { errorResponse: () => shared }).route(Effect.die("boom"))
    const bodies = (await Promise.all([call(POST), call(POST)])).map(({ body }) => body)
    expect(bodies.sort()).toEqual(["Internal Server Error", "shared"])
    expect(logged.mock.calls.flat().map(String).join("\n")).toContain("errorResponse returned a Response whose body was already read")
  })

  it("can't send Response.error(), and null passes like undefined", async () => {
    const { App, reports } = setup(() => Response.error())
    expect((await call(App.route(Effect.fail(new Broken())))).status).toBe(500)
    expect((await call(App.route(Effect.sync(() => Response.error())))).status).toBe(500)
    expect(reports).toEqual(["route", "route"])
    const { App: Null } = setup(() => null as never)
    expect((await call(Null.route(Nav.unauthorized))).body).toBe("Unauthorized")
  })
})

describe("every failure against every errorResponse", () => {
  const interrupted = Effect.gen(function*() {
    const fiber = yield* Effect.forkDetach(Effect.never)
    yield* Fiber.interrupt(fiber)
    return yield* Fiber.join(fiber)
  })
  const cleanup = Effect.ensuring(Effect.die("cleanup"))
  interface Failure {
    readonly run: Effect.Effect<Response, unknown>
    /** What seam answers on its own: a status, or a throw to Next.js. */
    readonly own: number | "NEXT_REDIRECT"
    /** `fault` is always told, `typed` when the answer is 500 or more, `news` never. */
    readonly kind: "fault" | "typed" | "news"
    readonly asked?: false
  }
  const failures: Record<string, Failure> = {
    "a typed error": { run: Effect.fail(new Broken()), own: 500, kind: "typed" },
    "a defect": { run: Effect.die("boom"), own: 500, kind: "fault" },
    "a typed error whose cleanup died": { run: cleanup(Effect.fail(new Broken())), own: 500, kind: "fault" },
    "an interruption nobody asked for": { run: interrupted, own: 500, kind: "fault" },
    "its own fiber interrupted": { run: Effect.withFiber<never>((fiber) => (fiber.interruptUnsafe(), Effect.never)), own: 500, kind: "fault" },
    "Nav.unauthorized": { run: Nav.unauthorized, own: 401, kind: "news" },
    "Nav.notFound whose cleanup died": { run: cleanup(Nav.notFound), own: 404, kind: "fault" },
    "Nav.redirect": { run: Nav.redirect("/x"), own: 307, kind: "news", asked: false },
    "Next's redirect()": { run: Effect.sync(() => redirect("/x")), own: "NEXT_REDIRECT", kind: "news", asked: false },
    "bad input": { run: ok, own: 400, kind: "news" },
  }
  const used = new Response("used")
  const says: Record<string, (() => unknown) | undefined> = {
    "is not set": undefined,
    "passes": () => undefined,
    "answers 200": () => new Response("mine", { status: 200 }),
    "answers 404": () => new Response("mine", { status: 404 }),
    "answers 500": () => new Response("mine", { status: 500 }),
    "redirects through Next.js": () => redirect("/login"),
    "throws": () => { throw new Error("mapper broke") },
    "gives a used Response": () => used,
    "gives no Response": () => ({ status: 200 }),
  }
  const pairs = Object.keys(failures).flatMap((failure) => Object.keys(says).map((says) => [failure, says] as const))

  it.each(pairs)("%s, and errorResponse %s", async (name, how) => {
    await used.text().catch(() => "")
    const failure = failures[name]!
    const { App, logged, reports } = setup((says[how] ?? null) as Seam.ErrorResponse | null)
    const input = name === "bad input" ? { body: Schema.Struct({ n: Schema.Int }) } : {}
    const got = await call(App.route(input, () => failure.run), post("{}")).then(
      ({ status, body }) => ({ status, body }),
      (error: unknown) => digestOf(error).split(";")[0],
    )

    const asked = failure.asked !== false && !["is not set", "passes"].includes(how)
    const broken = asked && ["throws", "gives a used Response", "gives no Response"].includes(how)
    const answered = asked && how.startsWith("answers ") ? Number(how.slice(8)) : undefined
    if (broken) expect(got).toEqual({ status: 500, body: "Internal Server Error" })
    else if (answered !== undefined) expect(got).toEqual({ status: answered, body: "mine" })
    else if (asked) expect(got).toBe("NEXT_REDIRECT")
    else if (typeof failure.own === "string") expect(got).toBe(failure.own)
    else expect(got).toMatchObject({ status: failure.own })

    const redirected = asked && how === "redirects through Next.js"
    const told = broken || failure.kind === "fault" || (failure.kind === "typed" && !redirected && (answered ?? 500) >= 500)
    // Effect runs nothing more on an interrupted fiber, so the app is asked after the report, and its own error is a second line.
    const late = broken && name === "its own fiber interrupted" ? 1 : 0
    expect({ logged: logged.mock.calls.length, reported: reports.length }).toEqual(told ? { logged: 1 + late, reported: 1 } : { logged: 0, reported: 0 })
  })
})

it("without errorResponse every answer stays as it was", async () => {
  const { App } = setup(null)
  const failures: ReadonlyArray<Effect.Effect<never, unknown>> = [Nav.unauthorized, Nav.forbidden, Nav.notFound, Effect.fail(new Broken()), Effect.die(1)]
  const answers = await Promise.all(failures.map((failure) => call(App.route(failure))))
  expect(answers.map(({ status, body }) => `${status} ${body}`)).toEqual(["401 Unauthorized", "403 Forbidden", "404 Not Found", "500 Internal Server Error", "500 Internal Server Error"])
})

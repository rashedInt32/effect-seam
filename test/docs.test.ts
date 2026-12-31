/**
 * Copies of README and skill snippets, compiled and run. Each block mirrors
 * one snippet, so a change to a snippet needs its copy changed here too. The
 * last block checks every API name the README, the skill and the docs pages
 * use, copied or not.
 */
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Layer, Option, Ref, Schema, type Scope, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApi, HttpApiClient, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Form, Sse } from "../src/client.ts"
import { ActionResult, Nav, Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"

class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", { retryAfterMs: Schema.Number }) {}
class AccountNotFound extends Schema.TaggedError<AccountNotFound>()("AccountNotFound", {}) {}
const NewJob = Schema.Struct({
  type: Schema.Literals(["resize-image", "send-email"]),
  priority: Schema.Int,
  note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
})
type NewJob = typeof NewJob.Type
interface Job {
  readonly id: string
  readonly type: string
}

class Jobs extends Context.Service<Jobs, {
  readonly submit: (input: NewJob) => Effect.Effect<Job, QueueFull>
  readonly find: (id: string) => Effect.Effect<Job>
}>()("docs/Jobs") {}
class Accounts extends Context.Service<Accounts, {
  readonly find: (id: string) => Effect.Effect<{ readonly closed: boolean }, AccountNotFound>
}>()("docs/Accounts") {}

const JobsLive = Layer.succeed(Jobs, Jobs.of({
  submit: (input) => Effect.succeed({ id: "j1", type: input.type }),
  find: (id) => Effect.succeed({ id, type: "send-email" }),
}))
// RUNTIME.md: work after the response.
class Analytics extends Context.Service<Analytics, {
  readonly track: (event: string, id: string) => Effect.Effect<void>
  readonly events: Ref.Ref<ReadonlyArray<string>>
}>()("docs/Analytics") {}
const AnalyticsLive = Layer.effect(
  Analytics,
  Effect.map(Ref.make<ReadonlyArray<string>>([]), (events) =>
    Analytics.of({ events, track: (event, id) => Ref.update(events, (all) => [...all, `${event} ${id}`]) })),
)

// SKILL.md: the minimal service.
class Notes extends Context.Service<Notes, {
  readonly list: Effect.Effect<ReadonlyArray<string>>
  readonly add: (text: string) => Effect.Effect<void>
}>()("app/Notes") {}

const NotesLive = Layer.effect(
  Notes,
  Effect.gen(function*() {
    const notes = yield* Ref.make<ReadonlyArray<string>>([])
    return Notes.of({
      list: Ref.get(notes),
      add: (text) => Ref.update(notes, (all) => [...all, text]),
    })
  }),
)

const AccountsLive = Layer.succeed(Accounts, Accounts.of({ find: () => Effect.succeed({ closed: false }) }))

// TESTING.md
const greeting = Effect.gen(function*() {
  const who = (yield* Seam.header("x-who")) ?? "there"
  yield* Seam.setCookie("greeted", who)
  return `hello ${who}`
})

describe("docs", () => {
  it.effect("TESTING.md: greets the caller from the x-who header", () =>
    Effect.gen(function*() {
      expect(yield* greeting).toBe("hello ada")
      expect(yield* Seam.cookie("greeted")).toBe("ada")
    }).pipe(Effect.provide(Seam.testLayer({ headers: { "x-who": "ada" } }))))

  it("TESTING.md: SeamTest answers 404 for a missing job", async () => {
    const App = Seam.make(Layer.empty, { key: "docs-seamtest" })
    const JobPage = App.page({ params: Schema.Struct({ id: Schema.String }) }, () => Nav.notFound)
    const outcome = await SeamTest.page(JobPage, { params: { id: "nope" }, cookies: { session: "s1" } })
    expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "notFound" } })
  })

  it.effect("SKILL.md: the minimal service keeps notes", () =>
    Effect.gen(function*() {
      const notes = yield* Notes
      yield* notes.add("one")
      expect(yield* notes.list).toEqual(["one"])
    }).pipe(Effect.provide(NotesLive)))

  it("RUNTIME.md: Seam.after tracks a submitted job once the action ends", async () => {
    const App = Seam.make(Layer.mergeAll(JobsLive, AnalyticsLive), { key: "docs-after" })
    const submitJob = App.action({ input: NewJob, errors: [QueueFull] }, (input) =>
      Effect.gen(function*() {
        const jobs = yield* Jobs
        const analytics = yield* Analytics
        const job = yield* jobs.submit(input)
        yield* Seam.after(analytics.track("job-submitted", job.id))
        return job
      }))
    await SeamTest.action(submitJob, { type: "send-email", priority: 1, note: "hi" })
    const events = await App.run(Effect.gen(function*() {
      const analytics = yield* Analytics
      return yield* Ref.get(analytics.events)
    }))
    expect(events).toEqual(["job-submitted j1"])
  })

  it("PAGES.md: a guarded page gets the user, and a signed-out visitor goes to /login", async () => {
    interface User {
      readonly name: string
    }
    class Unauthenticated extends Schema.TaggedError<Unauthenticated>()("Unauthenticated", {}) {}
    class Sessions extends Context.Service<Sessions, {
      readonly current: Effect.Effect<User, Unauthenticated, Seam.RequestContext>
    }>()("docs/Sessions") {}
    const SessionsLive = Layer.succeed(Sessions, Sessions.of({
      current: Effect.flatMap(Seam.cookie("session"), (token) =>
        token === "s1" ? Effect.succeed({ name: "ada" }) : Effect.fail(new Unauthenticated())),
    }))
    const App = Seam.make(SessionsLive, { key: "docs-guards" })
    // lib/guards.ts
    class CurrentUser extends Context.Service<CurrentUser, User>()("app/CurrentUser") {}
    const SignedIn = App.with(CurrentUser, Sessions.use((sessions) => sessions.current).pipe(
      Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
    ))
    // app/(signed-in)/account/page.tsx
    const AccountPage = SignedIn.page(Effect.fn("AccountPage")(function*() {
      const user = yield* CurrentUser
      return user.name
    }))
    expect(await SeamTest.page(AccountPage, { cookies: { session: "s1" } })).toEqual({ _tag: "Rendered", node: "ada" })
    expect(await SeamTest.page(AccountPage)).toMatchObject({ navigation: { kind: "redirect", url: "/login" } })
  })

  it("no sample file turns a page dynamic with a line that new Next.js apps refuse", () => {
    const root = fileURLToPath(new URL("../docs/snippets/", import.meta.url))
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file))
    expect(files.length).toBeGreaterThan(20)
    expect(files.filter((file) => /^export const dynamic\b/m.test(readFileSync(root + file, "utf8")))).toEqual([])
  })

  // React has a function called `use`, so the lint rules in create-next-app take `Jobs.use(...)` for a misplaced hook.
  it("no sample calls a service with .use, which a new Next.js app's linter rejects", () => {
    const root = fileURLToPath(new URL("../", import.meta.url))
    const files = ["README.md", ...["docs/guide", "docs/reference", "docs/snippets", "skills"].flatMap((dir) =>
      readdirSync(root + dir, { recursive: true, encoding: "utf8" }).filter((file) => /\.(md|tsx?)$/.test(file)).map((file) => `${dir}/${file}`))]
    const comments = readFileSync(`${root}src/App.ts`, "utf8").split("\n").filter((line) => /^\s*\*/.test(line)).join("\n")
    const samples = [["src/App.ts", comments] as const, ...files.map((file) => [file, readFileSync(root + file, "utf8")] as const)]
    expect(samples.length).toBeGreaterThan(40)
    expect(samples.filter(([, text]) => /\b[A-Z]\w*\.use\(/.test(text)).map(([file]) => file)).toEqual([])
  })

  it("snippets compile", () => {
    expect(typeof snippets).toBe("function")
  })
})

// Never called: only type-checked.
const snippets = () => {
  const App = Seam.make(Layer.mergeAll(JobsLive, AccountsLive))

  // ACTIONS.md: define and call with data.
  const submitJob = App.action(
    { input: NewJob, errors: [QueueFull] },
    Effect.fn("submitJob")(function*(input) {
      const jobs = yield* Jobs
      const job = yield* jobs.submit(input)
      return { id: job.id }
    }),
  )
  const onClick = async () => {
    const result = await submitJob({ type: "send-email", priority: 1, note: "weekly digest" })
    if (ActionResult.isSuccess(result)) return result.value.id
    if (result.error._tag === "QueueFull") return result.error.retryAfterMs
    return result.error.issues.length
  }
  void onClick

  // ROUTES.md: decoded body, then a params route.
  const POST = App.route({ body: NewJob }, (_request, { body }) =>
    Effect.gen(function*() {
      const jobs = yield* Jobs
      return yield* jobs.submit(body).pipe(
        Effect.map((job) => Response.json(job, { status: 201 })),
        Effect.catchTag("QueueFull", (error) => Effect.succeed(Response.json(error, { status: 503 }))),
      )
    }))
  const GET = App.route(
    { params: Schema.Struct({ id: Schema.String }) },
    (_request, { params }) =>
      Effect.gen(function*() {
        const jobs = yield* Jobs
        const job = yield* jobs.find(params.id)
        return Response.json(job)
      }),
  )
  const LIST = App.route(Effect.gen(function*() {
    const jobs = yield* Jobs
    return Response.json(yield* jobs.find("recent"))
  }))
  void POST
  void GET
  void LIST

  // ROUTES.md and README: a Cache-Control header from typed parts.
  const CACHED = App.route(Effect.gen(function*() {
    const jobs = yield* Jobs
    return Response.json(yield* jobs.find("recent"), {
      headers: { "Cache-Control": Seam.cacheControl({ visibility: "public", maxAge: "1 minute" }) },
    })
  }))
  void CACHED

  // ACTIONS.md: after a mutation, with typed cache invalidation.
  const archiveJob = App.action(
    { input: Schema.Struct({ id: Schema.String }) },
    Effect.fn("archiveJob")(function*({ id }) {
      const jobs = yield* Jobs
      yield* jobs.find(id)
      yield* Seam.setCookie("last-archived", id, { httpOnly: true, sameSite: "lax" })
      yield* Seam.deleteCookie("draft", { path: "/jobs" })
      yield* Seam.revalidatePath("/jobs")
      yield* Seam.updateTag("jobs")
      return yield* Nav.redirect("/jobs")
    }),
  )
  void archiveJob

  // PAGES.md: params plus searchParams.
  App.page(
    {
      params: Schema.Struct({ id: Schema.Int }),
      searchParams: Schema.Struct({ tab: Schema.optional(Schema.Literals(["log", "files"])) }),
    },
    Effect.fn("RunPage")(function*({ params, searchParams }) {
      const tab: "log" | "files" = searchParams.tab ?? "log"
      const id: number = params.id
      return `${id} ${tab}`
    }),
  )

  // PAGES.md: an async server component, with strings in place of JSX.
  const RecentJobs = App.component(
    Effect.fn("RecentJobs")(function*(props: { readonly limit: number }) {
      const jobs = yield* Jobs
      const recent = yield* jobs.find("recent")
      return [recent].slice(0, props.limit).map((job) => job.id).join(",")
    }),
  )
  void RecentJobs

  // PAGES.md: metadata through App.fn with a params schema.
  App.fn(
    { params: Schema.Struct({ id: Schema.String }) },
    Effect.fn("JobMetadata")(function*({ params }) {
      const jobs = yield* Jobs
      const job = yield* jobs.find(params.id)
      return { title: `Job ${job.id}` }
    }),
  )

  // ERRORS.md: catchTag leaves navigation alone; a catch-all re-fails it.
  App.page(
    Effect.gen(function*() {
      const accounts = yield* Accounts
      const account = yield* accounts.find("a1")
      if (account.closed) return yield* Nav.redirect("/closed")
      return "open"
    }).pipe(Effect.catchTag("AccountNotFound", () => Nav.notFound)),
  )
  App.page(
    Nav.redirect("/login").pipe(
      Effect.catch((error) => Nav.isNavigation(error) ? Effect.fail(error) : Effect.succeed("fallback")),
    ),
  )

  // ERRORS.md: an error reporter in the app layer.
  const tracker = { capture: (_error: unknown, _tags: Record<string, string>) => undefined }
  const ReporterLive = Layer.succeed(Seam.ErrorReporter, {
    report: ({ entry, cause }) => Effect.sync(() => tracker.capture(Cause.squash(cause), { entry })),
  })
  void ReporterLive

  // PAGES.md: one load per render with Seam.cached.
  class JobNotFound extends Schema.TaggedError<JobNotFound>()("JobNotFound", { id: Schema.String }) {}
  class JobStore extends Context.Service<JobStore, {
    readonly find: (id: string) => Effect.Effect<{ readonly type: string }, JobNotFound>
  }>()("docs/JobStore") {}
  const Params = Schema.Struct({ id: Schema.String })
  const PagesApp = Seam.make(Layer.succeed(JobStore, JobStore.of({ find: () => Effect.succeed({ type: "send-email" }) })))
  const findJob = Seam.cached((id: string) =>
    Effect.gen(function*() {
      const jobs = yield* JobStore
      return yield* jobs.find(id)
    }).pipe(Effect.catchTag("JobNotFound", () => Nav.notFound))
  )
  PagesApp.page({ params: Params }, ({ params }) => Effect.map(findJob(params.id), (job) => job.type))
  PagesApp.fn({ params: Params }, ({ params }) => Effect.map(findJob(params.id), (job) => ({ title: job.type })))

  // ROUTES.md: server-sent events, sent and listened to with one schema.
  const JobEvent = Schema.Struct({ id: Schema.String, createdAt: Schema.Date })
  class JobFeed extends Context.Service<JobFeed, {
    readonly subscribe: Effect.Effect<Stream.Stream<typeof JobEvent.Type>, never, Scope.Scope>
  }>()("docs/JobFeed") {}
  Seam.make(Layer.succeed(JobFeed, JobFeed.of({ subscribe: Effect.succeed(Stream.empty) }))).route(Effect.gen(function*() {
    const jobs = yield* JobFeed
    return yield* Seam.sse(jobs.subscribe, JobEvent)
  }))
  const setJobs = (_update: (all: ReadonlyArray<typeof JobEvent.Type>) => ReadonlyArray<typeof JobEvent.Type>) => undefined
  const stop: () => void = Sse.listen("/api/jobs/stream", JobEvent, (job) => setJobs((all) => [job, ...all]))
  void stop

  // ROUTES.md: the HttpApi definition, and a typed client for it.
  class JobsGroup extends HttpApiGroup.make("jobs")
    .add(HttpApiEndpoint.get("count", "/count", { success: Schema.Struct({ count: Schema.Number }) }))
    .prefix("/jobs")
  {}
  class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}
  const countJobs = Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    return yield* client.jobs.count()
  }).pipe(Effect.provide(FetchHttpClient.layer))
  const typed: Effect.Effect<{ readonly count: number }, unknown> = countJobs
  void typed
}

// Every `App.x`, `Seam.x`, `Nav.x` and the like that the README, the skill or a
// docs page names must exist: a runtime member, or a type its module exports.
// Inline code in docs pages is not compiled, so this catches a renamed or
// removed name there too.
describe("names the docs use", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8")
  const markdown = (dir: string): ReadonlyArray<string> =>
    readdirSync(fileURLToPath(new URL(`../${dir}`, import.meta.url)), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".md"))
      .map((file) => `${dir}/${file}`)
  const files = ["README.md", ...markdown("skills/effect-seam"), ...markdown("docs/guide"), ...markdown("docs/reference")]
  const app = Seam.make(Layer.empty, { key: "docs-names" })
  const namespaces: Record<string, { readonly value: object; readonly source: string }> = {
    App: { value: app, source: "src/App.ts" },
    Seam: { value: Seam, source: "src/Seam.ts" },
    Nav: { value: Nav, source: "src/Nav.ts" },
    ActionResult: { value: ActionResult, source: "src/ActionResult.ts" },
    Form: { value: Form, source: "src/Form.ts" },
    Sse: { value: Sse, source: "src/Sse.ts" },
    SeamTest: { value: SeamTest, source: "src/SeamTest.ts" },
  }
  // Named on purpose as gone.
  const removed = new Set(["ActionResult.Of"])

  it("exist in the API", () => {
    const missing: Array<string> = []
    for (const file of files) {
      for (const [, ns, name] of read(file).matchAll(/\b(App|Seam|Nav|ActionResult|Form|Sse|SeamTest)\.([A-Za-z_]\w*)/g)) {
        const { value, source } = namespaces[ns!]!
        if (removed.has(`${ns}.${name}`) || name! in value) continue
        if (new RegExp(`export (?:type|interface|declare const) ${name}\\b|^\\s+${name},$`, "m").test(read(source))) continue
        missing.push(`${file}: ${ns}.${name}`)
      }
    }
    expect([...new Set(missing)]).toEqual([])
  })
})

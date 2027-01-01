/**
 * Type-level guarantees. `npm run typecheck` compiles this file; the runtime
 * test only proves it was loaded. Each `@ts-expect-error` must stay an error.
 */
import type { NextRequest } from "next/server"
import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema, type Scope, Stream } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { type ReactNode, useActionState } from "react"
import { useActionForm } from "../src/client.ts"
import { ActionResult, Form, Nav, Seam } from "../src/index.ts"

class Jobs extends Context.Service<Jobs, { readonly count: Effect.Effect<number> }>()("types/Jobs") {}
class Missing extends Context.Service<Missing, { readonly x: number }>()("types/Missing") {}
class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", { retryAfterMs: Schema.Number }) {}

const App = Seam.make(Layer.succeed(Jobs, Jobs.of({ count: Effect.succeed(1) })))

const NewJob = Schema.Struct({ type: Schema.String, count: Schema.Int })

const createJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn(function*(input) {
    expectTypeOf(input).toEqualTypeOf<{ readonly type: string; readonly count: number }>()
    const jobs = yield* Jobs
    return yield* jobs.count
  }),
)

// Never called: only type-checked.
const typeChecks = () => {
  // Options take an explicit undefined under exactOptionalPropertyTypes, as from an unset env var.
  const fromEnv = undefined as number | undefined
  const flag = undefined as boolean | undefined
  App.route({ maxBodySize: fromEnv, body: undefined }, () => Effect.succeed(new Response()))
  App.action(Effect.fn(function*() {
    yield* Seam.setCookie("a", "b", { secure: flag, maxAge: fromEnv })
    return yield* Nav.redirect("/", { replace: flag })
  }))
  Seam.make(Layer.empty, { key: undefined as string | undefined })
  // `messages` may use the app's services and the request, and nothing else.
  const words: Seam.InputMessages = ({ rule }) => rule === "required" ? "x" : undefined
  Seam.make(Layer.succeed(Jobs, Jobs.of({ count: Effect.succeed(1) })), { messages: Effect.as(Effect.all([Jobs, Seam.cookie("lang")]), words) })
  // @ts-expect-error Missing is not provided by the app layer
  Seam.make(Layer.empty, { messages: Effect.as(Missing, words) })
  // The route options and what App.api provides are nameable.
  const routeOptions: Seam.RouteOptions = { maxBodySize: 1024 }
  App.route(routeOptions, () => Effect.succeed(new Response()))
  expectTypeOf<Seam.ApiProvided>().not.toBeNever()
  // Pages may read request data but must not write cookies.
  App.page(Effect.fn(function*() {
    yield* Seam.header("x")
    return null
  }))
  // @ts-expect-error CookieWriter is only provided to actions and route handlers.
  App.page(Effect.fn(function*() {
    yield* Seam.setCookie("a", "b")
    return null
  }))
  // @ts-expect-error A service the app layer does not provide.
  App.page(Effect.fn(function*() {
    yield* Missing
    return null
  }))
  // Actions and route handlers may write cookies.
  App.action(Seam.setCookie("a", "b"))
  App.route(Effect.as(Seam.setCookie("a", "b"), new Response()))

  // Seam.sse: a scoped subscription's Scope is handled, and values must match the schema.
  const subscribe = Effect.succeed(Stream.make({ n: 1 })) as Effect.Effect<Stream.Stream<{ n: number }>, never, Scope.Scope>
  App.route(Seam.sse(subscribe, Schema.Struct({ n: Schema.Number })))
  App.route(Seam.sse(Stream.make({ n: 1 }), Schema.Struct({ n: Schema.Number })))
  // @ts-expect-error The stream's values do not match the schema.
  App.route(Seam.sse(Stream.make({ n: "1" }), Schema.Struct({ n: Schema.Number })))

  // Call shapes.
  void createJob({ type: "email", count: 1 })
  void createJob(new FormData())
  // @ts-expect-error Wrong input shape.
  void createJob({ type: 1 })

  // Fits <form action> and useActionState.
  const formAction: (formData: FormData) => void | Promise<void> = createJob
  void formAction
  const [state] = useActionState(createJob, ActionResult.initial)
  if (ActionResult.isFailure(state)) {
    expectTypeOf(state.error).toEqualTypeOf<
      { readonly _tag: "QueueFull"; readonly retryAfterMs: number } | ActionResult.InvalidInput<"type" | "count">
    >()
  }
  if (ActionResult.isSuccess(state)) expectTypeOf(state.value).toEqualTypeOf<number>()

  // Field errors are keyed by the input's top-level fields, plus nested paths under them.
  const errors = ActionResult.fieldErrors(state)
  expectTypeOf(errors.count).toEqualTypeOf<ReadonlyArray<string> | undefined>()
  expectTypeOf(errors["type[0]"]).toEqualTypeOf<ReadonlyArray<string> | undefined>()
  // @ts-expect-error Not a field of the input.
  void errors.cuont
  // A loosely typed state keeps string keys.
  void ActionResult.fieldErrors(state as ActionResult.ActionState<unknown, unknown>).anything
  // An InvalidInput with the default type parameter keeps string keys too.
  void ActionResult.fieldErrors(state as ActionResult.ActionState<number, ActionResult.InvalidInput>).anything

  // ResultOf is a data call's result. StateOf adds Idle, for useActionState.
  type JobError = { readonly _tag: "QueueFull"; readonly retryAfterMs: number } | ActionResult.InvalidInput<"type" | "count">
  expectTypeOf<ActionResult.ResultOf<typeof createJob>>().toEqualTypeOf<ActionResult.ActionResult<number, JobError>>()
  expectTypeOf<ActionResult.StateOf<typeof createJob>>().toEqualTypeOf<ActionResult.ActionState<number, JobError>>()
  const [typed] = useActionState<ActionResult.StateOf<typeof createJob>, FormData>(createJob, ActionResult.initial)
  void typed

  // useActionForm names the input's fields, and its props fit a field that wants a plain string.
  const form = useActionForm(createJob)
  expectTypeOf(form.state).toEqualTypeOf<ActionResult.StateOf<typeof createJob>>()
  expectTypeOf(form.field("type").defaultValue).toEqualTypeOf<string | undefined>()
  expectTypeOf(form.field("type", ["a"]).defaultValue).toEqualTypeOf<Array<string> | undefined>()
  expectTypeOf(form.error("count")).toEqualTypeOf<string | undefined>()
  void [form.field("count", 1), form.field("type[0]"), form.checkbox("type", { value: "a", checked: true }), form.error("")]
  // @ts-expect-error Not a field of the input.
  void form.field("cuont")
  // @ts-expect-error Not a field of the input.
  void form.checkbox("cuont")
  // @ts-expect-error Not a field of the input.
  void form.error("cuont")
  // Options typed wider than they are keep their fields, by any name.
  const wideOptions: Seam.ActionOptions = { input: Schema.Struct({ email: Schema.String }) }
  void useActionForm(App.action(wideOptions, Effect.succeed(1))).field("email")
  // An action with no input has no fields, and still fits.
  const bare = useActionForm(App.action(Effect.succeed(1)))
  // @ts-expect-error It has no fields.
  void bare.field("anything")

  // Typed params.
  App.page(
    { params: Schema.Struct({ id: Schema.Int }) },
    ({ params }) => {
      expectTypeOf(params.id).toEqualTypeOf<number>()
      return Effect.succeed(null)
    },
  )

  // App.api accepts routes that need app services and the router, and rejects a missing service.
  App.api(Layer.effectDiscard(Effect.gen(function*() {
    yield* Jobs
    yield* HttpRouter.HttpRouter
  })))
  // @ts-expect-error Missing is not provided by the app layer
  App.api(Layer.effectDiscard(Effect.gen(function*() {
    yield* Missing
  })))

  // With `output`, the handler returns the schema's Type and the client sees its Encoded form.
  const Stamp = Schema.Struct({ at: Schema.DateFromString })
  const stamped = App.action({ output: Stamp }, Effect.succeed({ at: new Date(0) }))
  type StampedValue = ActionResult.ResultOf<typeof stamped> extends infer R ? R extends { readonly _tag: "Success"; readonly value: infer V } ? V : never : never
  expectTypeOf<StampedValue>().toEqualTypeOf<{ readonly at: string }>()
  // @ts-expect-error the handler must return the output schema's Type
  App.action({ output: Stamp }, Effect.succeed({ at: "not a date" }))

  // `next build` rejects a route export whose second argument type admits
  // `undefined` or does not fit `{ params: Promise<Segments> }`.
  type SecondArg<F> = F extends (...args: [any, infer C]) => any ? C : never
  const GET = App.route(Effect.succeed(new Response("ok")))
  const ItemGET = App.route({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed(new Response("ok")))
  const plain: { params: Promise<{}> } = null as unknown as SecondArg<typeof GET>
  const segment: { params: Promise<{ id: string }> } = null as unknown as SecondArg<typeof ItemGET>
  void plain
  void segment
  // What Next's generated validator asks of `GET` in app/items/[id]/route.ts.
  type Expected = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response | void> | Response | void
  const valid: ReadonlyArray<Expected> = [GET, ItemGET]
  void valid

  // A handler that ignores them may leave them out, as in Next.js, so a test can call `GET()`.
  void (() => GET())
  void (() => GET(new Request("http://x/")))
  void (() => ItemGET(new Request("http://x/"), { params: Promise.resolve({ id: "1" }) }))
  // @ts-expect-error a route that decodes params needs them
  void (() => ItemGET(new Request("http://x/")))
  // Options typed wider than their value may hold a params schema, so a call needs both arguments too.
  const wide = App.route(null as unknown as Seam.RouteOptions, () => Effect.succeed(new Response()))
  // @ts-expect-error the options may decode params
  void (() => wide())
  const maybe = App.route({ params: Schema.Struct({ id: Schema.Int }) as Schema.Struct<{ readonly id: typeof Schema.Int }> | undefined }, () => Effect.succeed(new Response()))
  // @ts-expect-error the options may decode params
  void (() => maybe(new Request("http://x/")))
  const none = App.route({ params: undefined, body: undefined }, () => Effect.succeed(new Response()))
  void (() => none())
  const never = App.route({} as { readonly params?: undefined }, () => Effect.succeed(new Response()))
  void (() => never())

  // App.api handlers take Next's route context too, required like App.route's.
  const api = App.api(HttpRouter.add("GET", "/*", Effect.succeed(HttpServerResponse.text("ok"))))
  const apiContext: { params: Promise<{ path: string[] }> } = null as unknown as SecondArg<typeof api.GET>
  void apiContext

  // Layout slots are typed props next to children.
  App.layout({ slots: ["team"] }, ({ children, team }) => {
    expectTypeOf(team).toEqualTypeOf<ReactNode>()
    expectTypeOf(children).toEqualTypeOf<ReactNode>()
    return Effect.succeed(null)
  })
  // A slot the options don't declare is an error: test/type-errors/cases.tsx, UndeclaredSlot.

  // Route body and query are typed by their schemas, and undefined when not declared.
  App.route(
    { body: Schema.Struct({ n: Schema.Int }), searchParams: Schema.Struct({ q: Schema.String }) },
    (_request, { body, searchParams }) => {
      expectTypeOf(body).toEqualTypeOf<{ readonly n: number }>()
      expectTypeOf(searchParams).toEqualTypeOf<{ readonly q: string }>()
      return Effect.succeed(new Response())
    },
  )
  App.route((_request, { body, searchParams }) => {
    expectTypeOf(body).toEqualTypeOf<undefined>()
    expectTypeOf(searchParams).toEqualTypeOf<undefined>()
    return Effect.succeed(new Response())
  })

  // Form fields type as the browser sends them, decoded.
  const Fields = Schema.Struct({ agree: Form.Checkbox, age: Form.Optional(Schema.Int), avatar: Form.Optional(Form.File) })
  expectTypeOf<typeof Fields.Type>().toEqualTypeOf<{
    readonly agree: boolean
    readonly age?: number | undefined
    readonly avatar?: File | undefined
  }>()
}

describe("types", () => {
  it("compile", () => {
    expect(typeof typeChecks).toBe("function")
  })
})

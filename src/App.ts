/**
 * The App: every Next.js entry point as an Effect on one runtime.
 *
 * @since 0.1.0
 */
import { Cause, Context, Effect, Exit, type FileSystem, type Layer, type Path, Schema, SchemaIssue } from "effect"
import type { Etag, HttpPlatform, HttpRouter } from "effect/http"
import type { ReactNode } from "react"
import * as ActionResult from "./ActionResult.ts"
import { scheduleAfter } from "./After.ts"
import { ActionResponse, CacheWriter, liveActionResponse, liveCacheWriter } from "./Cache.ts"
import { mountApi, routeKey } from "./internal/api.ts"
import * as Body from "./internal/body.ts"
import { observe, parentFrom, whenTracing } from "./internal/observe.ts"
import {
  findNavigation,
  firstFailure,
  navigate,
  navigationResponse,
  rethrowNextErrors,
  throwFailure,
  toThrowable,
} from "./internal/exit.ts"
import * as Runtime from "./internal/runtime.ts"
import { findUnsendable, openFieldWarning, unsendableMessage } from "./internal/sendable.ts"
import * as Nav from "./Nav.ts"
import { CookieWriter, liveCookieWriter, liveRequestContext, RequestContext, type Snapshot, snapshot } from "./Request.ts"

/**
 * Any schema that decodes and encodes without services.
 *
 * @since 0.1.0
 */
export type Codec = Schema.Constraint & {
  readonly DecodingServices: never
  readonly EncodingServices: never
}

/**
 * A `Schema.TaggedError` class, or any struct-backed schema with a `_tag`.
 *
 * @since 0.1.0
 */
export type ErrorCodec = Codec & {
  readonly fields: Schema.Struct.Fields
  readonly Type: { readonly _tag: string }
}

/**
 * Route params as Next.js passes them.
 *
 * @since 0.1.0
 */
export type RawParams = Readonly<Record<string, string | ReadonlyArray<string> | undefined>>

/**
 * A handler: an Effect, or a function of props that returns one.
 * `Effect.fn("Name")(function*(props) { ... })` fits directly.
 *
 * @since 0.1.0
 */
export type Handler<Props, A, E, R> = Effect.Effect<A, E, R> | ((props: Props) => Effect.Effect<A, E, R>)

/**
 * @since 0.1.0
 */
export interface PageOptions {
  /**
   * Decodes route params. A param that fails the schema renders `not-found`.
   * Without it, the handler gets `params: undefined`, and seam never awaits
   * them, so the segment can still prerender.
   */
  readonly params?: Codec
  /** Decodes search params. Declaring this makes the page dynamic. */
  readonly searchParams?: Codec
}

/**
 * Options for `App.layout`.
 *
 * @since 0.2.0
 */
export interface LayoutOptions {
  /**
   * Decodes route params. A param that fails the schema renders `not-found`.
   * Without it, the handler gets `params: undefined`, and seam never awaits
   * them, so the segment can still prerender.
   */
  readonly params?: Codec
  /**
   * The layout's parallel-route slots, by folder name without the `@`. Each
   * one reaches the handler as a prop, next to `children`.
   *
   * @example
   * App.layout({ slots: ["team", "analytics"] }, ({ children, team, analytics }) => ...)
   */
  readonly slots?: ReadonlyArray<string>
}

/**
 * @since 0.1.0
 */
export interface PageProps<P, S> {
  readonly params: P
  readonly searchParams: S
}

/**
 * @since 0.1.0
 */
export interface LayoutProps<P> {
  readonly params: P
  readonly children: ReactNode
}

/**
 * Options for `App.route`.
 *
 * @since 0.2.0
 */
export interface RouteOptions {
  /** Decodes route params. A param that fails the schema answers 404. */
  readonly params?: Codec
  /** Decodes the query. A mismatch answers 400 with `InvalidInput`. A single value fills an array field. */
  readonly searchParams?: Codec
  /**
   * Decodes the body: JSON as written, or a form from strings, like an action
   * input. A mismatch or malformed body answers 400 with `InvalidInput`. A
   * body with no content type, or another type, answers 415. A form whose
   * `Origin` is another site answers 403, as Next.js checks for actions. The
   * raw request body is consumed.
   */
  readonly body?: Codec
  /**
   * The body size cap in bytes, checked while reading. Over it answers 413.
   * Default 1 MiB. Anything but a finite number, zero or more, throws when the
   * route is defined.
   */
  readonly maxBodySize?: number
}

/**
 * @since 0.1.0
 */
export interface RouteContext<P, S = undefined, B = undefined> {
  readonly params: P
  /** Decoded query, when the route declares `searchParams`. */
  readonly searchParams: S
  /** Decoded body, when the route declares `body`. */
  readonly body: B
}

/**
 * @since 0.1.0
 */
export interface ActionOptions {
  /**
   * Decodes the input. FormData is decoded through `Schema.fromFormData`, so
   * fields decode from strings. Use `Form.File` for file fields. A mismatch
   * returns `InvalidInput` with up to 100 issues. Input with more than 1,000
   * values reports only its first issue.
   */
  readonly input?: Codec
  /** Errors returned to the client as typed values. Anything else is hidden by Next.js. */
  readonly errors?: ReadonlyArray<ErrorCodec>
  /** Encodes the success value before it crosses to the client. */
  readonly output?: Codec
}

/**
 * A server action produced by `App.action`. One export serves three call
 * shapes:
 *
 * - `action(input)` returns the typed result.
 * - `<form action={action}>` posts a `FormData`. This shape is typed as
 *   `Promise<void>` so it fits React's `action` prop. Read form results with
 *   `useActionState` instead.
 * - `useActionState(action, ActionResult.initial)` passes the previous state
 *   and a `FormData`, and gets the typed result back as the new state.
 *
 * @since 0.1.0
 */
export interface Action<In, A, E> {
  (input: In): Promise<ActionResult.ActionResult<A, E>>
  (formData: FormData): Promise<void>
  (state: ActionResult.ActionState<A, E>, formData: FormData): Promise<ActionResult.ActionState<A, E>>
}

type ParamsOf<O> = O extends { readonly params: infer P extends Codec } ? P["Type"] : RawParams
/** Pages and layouts read params only when a schema asks, so a static shell can prerender. */
type DeclaredParamsOf<O> = O extends { readonly params: infer P extends Codec } ? P["Type"] : undefined
type SlotsOf<O> = O extends { readonly slots: ReadonlyArray<infer K extends string> }
  ? { readonly [Slot in Exclude<K, "params" | "children">]: ReactNode }
  : unknown
type BodyOf<O> = O extends { readonly body: infer B extends Codec } ? B["Type"] : undefined
type SearchOf<O> = O extends { readonly searchParams: infer S extends Codec } ? S["Type"] : undefined
type InputOf<O> = O extends { readonly input: infer I extends Codec } ? I["Type"] : void
type InputEncodedOf<O> = O extends { readonly input: infer I extends Codec } ? I["Encoded"] : void
/** Field names, as a form names them: the encoded input's top-level keys. */
type FieldsOf<T> = [T] extends [ReadonlyArray<unknown>] ? string : T extends object ? Extract<keyof T, string> : string
type ReturnOf<O, A> = O extends { readonly output: infer X extends Codec } ? X["Type"] : A
type ValueOf<O, A> = O extends { readonly output: infer X extends Codec } ? X["Encoded"] : A
type ErrorOf<O> =
  | (O extends { readonly errors: ReadonlyArray<infer X extends ErrorCodec> } ? X["Encoded"] : never)
  | (O extends { readonly input: Codec } ? ActionResult.InvalidInput<FieldsOf<InputEncodedOf<O>>> : never)

/**
 * Turns a requirement an entry point cannot meet into a short type error
 * that names the problem, instead of eight lines ending in an unrelated
 * service. `R2` stays unconstrained so it infers from the handler first.
 */
type Needs<R2, Allowed> = [Exclude<R2, Allowed>] extends [never] ? unknown : NeedsMessage<Exclude<R2, Allowed>>
type NeedsMessage<X> =
  & ([Extract<X, CookieWriter>] extends [never] ? unknown
    : { readonly "seam: cookie writes need an action or a route handler": CookieWriter })
  & ([Extract<X, CacheWriter>] extends [never] ? unknown
    : { readonly "seam: cache invalidation needs an action or a route handler": CacheWriter })
  & ([Extract<X, ActionResponse>] extends [never] ? unknown
    : { readonly "seam: updateTag and refresh need an action": ActionResponse })
  & ([Exclude<X, CookieWriter | CacheWriter | ActionResponse>] extends [never] ? unknown
    : { readonly "seam: the app layer does not provide": Exclude<X, CookieWriter | CacheWriter | ActionResponse> })

type DeclaredErrorOf<O> = O extends { readonly errors: ReadonlyArray<infer X extends ErrorCodec> } ? X["Type"] : never
/**
 * An action error that is neither declared nor navigation would be thrown to
 * Next.js and shown as a bare digest. Make the choice explicit. `unknown`
 * turns the check off, for entry points other than actions.
 */
type Listed<E, Declared> = [Exclude<E, Nav.Navigation | Declared>] extends [never] ? unknown : {
  readonly "seam: list this error in `errors`, or hide it with Effect.orDie": Exclude<E, Nav.Navigation | Declared>
}

/**
 * The Effect a handler returns, with both checks. They sit on the returned
 * Effect, not on the handler, so a handler that destructures its props still
 * infers `E` and `R2` before the checks run.
 */
type Checked<A, E, R2, Allowed, Declared = unknown> = Effect.Effect<A, E, R2> & Needs<R2, Allowed> & Listed<E, Declared>
type CheckedHandler<Props, A, E, R2, Allowed, Declared = unknown> =
  | Checked<A, E, R2, Allowed, Declared>
  | ((props: Props) => Checked<A, E, R2, Allowed, Declared>)

type NextPageProps = { readonly params: Promise<unknown>; readonly searchParams: Promise<unknown> }
// biome-ignore lint/suspicious/noExplicitAny: generateMetadata and image routes get per-route params from Next
type NextFnProps = { readonly params: Promise<any>; readonly searchParams?: Promise<any> }
type NextLayoutProps = { readonly params: Promise<unknown>; readonly children: ReactNode; readonly [slot: string]: unknown }
// Next checks each route export's second argument against its own
// `{ params: Promise<SegmentParams> }`, so this must not admit `undefined`
// and must accept any segment shape.
// biome-ignore lint/suspicious/noExplicitAny: mirrors Next's per-route params type
type NextRouteContext = { readonly params: Promise<any> }

/**
 * What `App.api` provides to a routes layer besides the app services: the
 * router, its request markers, and `HttpServer.layerServices`.
 *
 * @since 0.1.0
 */
export type ApiProvided =
  | HttpRouter.HttpRouter
  | HttpRouter.Request<"Requires", any>
  | HttpRouter.Request<"GlobalRequires", any>
  | HttpRouter.Request<"Error", any>
  | HttpRouter.Request<"GlobalError", any>
  | Path.Path
  | HttpPlatform.HttpPlatform
  | FileSystem.FileSystem
  | Etag.Generator

/**
 * One Next.js app on one Effect runtime. Create it once with `Seam.make` and
 * import it from every page, layout, action and route handler.
 *
 * `R` is what your app layer provides. Handlers may also use `RequestContext`
 * everywhere and `CookieWriter` in actions and route handlers.
 *
 * @since 0.1.0
 */
export interface App<R, ER> {
  /** The registry key. Two apps in one process need different keys. */
  readonly key: string

  /**
   * A page. Returns the default export for `page.tsx`.
   *
   * @example
   * export default App.page({ params: Schema.Struct({ id: Schema.String }) },
   *   Effect.fn("JobPage")(function*({ params }) {
   *     const jobs = yield* Jobs
   *     const job = yield* jobs.find(params.id)
   *     return <JobView job={job} />
   *   }))
   */
  readonly page: {
    <A extends ReactNode, E, R2>(
      handler: CheckedHandler<PageProps<undefined, undefined>, A, E, R2, R | RequestContext>,
    ): (props: NextPageProps) => Promise<ReactNode>
    <const O extends PageOptions, A extends ReactNode, E, R2>(
      options: O,
      handler: CheckedHandler<PageProps<DeclaredParamsOf<O>, SearchOf<O>>, A, E, R2, R | RequestContext>,
    ): (props: NextPageProps) => Promise<ReactNode>
  }

  /** A layout. Returns the default export for `layout.tsx`. */
  readonly layout: {
    <A extends ReactNode, E, R2>(
      handler: CheckedHandler<LayoutProps<undefined>, A, E, R2, R | RequestContext>,
    ): (props: NextLayoutProps) => Promise<ReactNode>
    <const O extends LayoutOptions, A extends ReactNode, E, R2>(
      options: O,
      handler: CheckedHandler<LayoutProps<DeclaredParamsOf<O>> & SlotsOf<O>, A, E, R2, R | RequestContext>,
    ): (props: NextLayoutProps) => Promise<ReactNode>
  }

  /**
   * A server action. Export the result from a `"use server"` file.
   *
   * The success value crosses to the browser through React's serializer,
   * which takes plain data, `Date`, `Map`, `Set` and the like, but no class
   * instances such as `Option` or `DateTime`. Return plain data, or declare an
   * `output` schema to encode the value first.
   *
   * @example
   * export const createJob = App.action({ input: NewJob, errors: [QueueFull] },
   *   Effect.fn("createJob")(function*(input) {
   *     const jobs = yield* Jobs
   *     return yield* jobs.create(input)
   *   }))
   */
  readonly action: {
    <A, E, R2>(
      handler: CheckedHandler<void, A, E, R2, R | RequestContext | CookieWriter | CacheWriter | ActionResponse, never>,
    ): Action<void, A, never>
    <const O extends ActionOptions, A, E, R2>(
      options: O,
      handler: CheckedHandler<
        InputOf<O>,
        ReturnOf<O, A>,
        E,
        R2,
        R | RequestContext | CookieWriter | CacheWriter | ActionResponse,
        DeclaredErrorOf<O>
      >,
    ): Action<InputEncodedOf<O>, ValueOf<O, A>, ErrorOf<O>>
  }

  /**
   * A route handler. Export it as `GET`, `POST` and so on from `route.ts`.
   * The request's abort signal interrupts the Effect.
   */
  readonly route: {
    <E, R2>(
      handler:
        | Checked<Response, E, R2, R | RequestContext | CookieWriter | CacheWriter>
        | ((
          request: Request,
          context: RouteContext<RawParams>,
        ) => Checked<Response, E, R2, R | RequestContext | CookieWriter | CacheWriter>),
    ): (request: Request, context: NextRouteContext) => Promise<Response>
    <const O extends RouteOptions, E, R2>(
      options: O,
      handler:
        | Checked<Response, E, R2, R | RequestContext | CookieWriter | CacheWriter>
        | ((
          request: Request,
          context: RouteContext<ParamsOf<O>, SearchOf<O>, BodyOf<O>>,
        ) => Checked<Response, E, R2, R | RequestContext | CookieWriter | CacheWriter>),
    ): (request: Request, context: NextRouteContext) => Promise<Response>
  }

  /**
   * Serves a core `HttpApi` (or any `HttpRouter` routes layer) from a catch-all
   * route, on the same services as the rest of the app.
   *
   * @example
   * // app/api/[...path]/route.ts
   * export const { GET, POST, PUT, PATCH, DELETE } = App.api(ApiRoutes)
   */
  readonly api: <E, RA extends R | ApiProvided>(
    routes: Layer.Layer<never, E, RA>,
  ) => Record<
    "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS",
    (request: Request, context: NextRouteContext) => Promise<Response>
  >

  /** Runs an Effect on the app runtime with page semantics. For scripts and one-off server code. */
  readonly run: <A, E, R2>(effect: Checked<A, E, R2, R | RequestContext>) => Promise<A>

  /**
   * An async server component, with page semantics. Render it from any
   * server component: `<JobList limit={5} />`. A component that needs no
   * props takes a plain Effect.
   *
   * @example
   * export const JobList = App.component(Effect.fn("JobList")(function*(props: { readonly limit: number }) {
   *   const jobs = yield* Jobs
   *   return <ul>{(yield* jobs.recent(props.limit)).map((job) => <li key={job.id}>{job.type}</li>)}</ul>
   * }))
   */
  readonly component: {
    <A extends ReactNode, E, R2>(
      handler: Checked<A, E, R2, R | RequestContext>,
    ): (props: {}) => Promise<ReactNode>
    <P, A extends ReactNode, E, R2>(
      handler: (props: P) => Checked<A, E, R2, R | RequestContext>,
    ): (props: P) => Promise<ReactNode>
  }

  /**
   * Wraps any async server export, such as `generateMetadata` or
   * `generateStaticParams`, with page semantics.
   */
  readonly fn: {
    <Args extends ReadonlyArray<unknown>, A, E, R2>(
      handler: (...args: Args) => Checked<A, E, R2, R | RequestContext>,
    ): (...args: Args) => Promise<A>
    /**
     * With options, the first argument is Next's props, and its `params` and
     * `searchParams` decode like a page's. A param that fails its schema
     * renders `not-found`. Other arguments, like `generateMetadata`'s
     * `parent`, pass through.
     *
     * @example
     * export const generateMetadata = App.fn({ params: Schema.Struct({ id: JobId }) },
     *   Effect.fn("JobMetadata")(function*({ params }) {
     *     const job = yield* Jobs.find(params.id)
     *     return { title: job.title }
     *   }))
     */
    <const O extends PageOptions, Rest extends ReadonlyArray<unknown>, A, E, R2>(
      options: O,
      handler: (props: PageProps<DeclaredParamsOf<O>, SearchOf<O>>, ...rest: Rest) => Checked<A, E, R2, R | RequestContext>,
    ): (props: NextFnProps, ...rest: Rest) => Promise<A>
  }
}

const toEffect = <Props, A, E, R>(handler: Handler<Props, A, E, R>, props: Props): Effect.Effect<A, E, R> =>
  Effect.isEffect(handler) ? handler : Effect.suspend(() => handler(props))

/**
 * Reads a schema from strings, the way URLs and forms carry values. A single
 * value also fills an array field, since `?tag=a` and one checked box send no
 * array. Plain data keeps the schema as written.
 */
const fromStrings = (schema: Codec): Codec => Schema.toCodecArrayFromSingle(Schema.toCodecStringTree(schema))

/**
 * Decodes params or searchParams, with a 404 on a mismatch. Built once per
 * entry point. In dev the 404 first logs the schema issue, since a schema that
 * doesn't fit the route would otherwise look like a missing page.
 */
const paramsDecoder = (
  schema: Codec | undefined,
  what: "params" | "searchParams",
): (raw: unknown) => Effect.Effect<unknown, Nav.Navigation> => {
  if (schema === undefined) return Effect.succeed
  const decode = Schema.decodeUnknownEffect(fromStrings(schema))
  return (raw) =>
    Effect.catch(decode(raw), (error) =>
      Runtime.currentMode() === "production"
        ? Nav.notFound
        : Effect.andThen(
          Effect.logWarning(`seam: the ${what} do not match the schema, so the response is a 404.\n${error.message}`),
          Nav.notFound,
        ))
}

/**
 * A real FormData only. A client can send an object with `getAll` and
 * `append` functions through React's reply format, so a shape check would let
 * it reach FormData-only code.
 */
const isFormData = (u: unknown): u is FormData => typeof FormData !== "undefined" && u instanceof FormData

const pickInput = (args: ReadonlyArray<unknown>): unknown =>
  args.length >= 2 && isFormData(args[1]) ? args[1] : args[0]

/**
 * A plain `<form action={action}>` post ignores the result, so in dev, say so
 * when that result is a Failure the user would never see.
 */
const dropped = <F extends ActionResult.ActionResult<unknown, unknown>>(args: ReadonlyArray<unknown>, result: F): F => {
  if (args.length === 1 && isFormData(args[0]) && Runtime.currentMode() === "development" && result._tag === "Failure") {
    const tag = (result.error as { readonly _tag?: unknown } | null)?._tag
    console.warn(
      `seam: a plain <form action> dropped a Failure (${String(tag)}). The browser never sees it. ` +
        "Use useActionState to show it.",
    )
  }
  return result
}

/** seam's own InvalidInput failure. Created and checked inside one module copy, so instanceof is safe. */
class InvalidInputFailure {
  readonly _tag = "InvalidInput"
  constructor(readonly issues: ReadonlyArray<ActionResult.Issue>) {}
}

/** A route request whose query or body seam refused before the handler ran. Internal, like InvalidInputFailure. */
class RouteInputFailure {
  constructor(readonly response: Response) {}
}

const invalidInputResponse = (issues: ReadonlyArray<ActionResult.Issue>): Response =>
  Response.json({ _tag: "InvalidInput", issues }, { status: 400 })

const refuse = (failure: InvalidInputFailure): RouteInputFailure =>
  new RouteInputFailure(invalidInputResponse(failure.issues))

const issueFormatter = SchemaIssue.makeFormatterStandardSchemaV1()

/** Enough to fix a form, small enough that a hostile payload cannot inflate the reply. */
const MAX_ISSUES = 100

const toIssues = (error: Schema.SchemaError): ReadonlyArray<ActionResult.Issue> =>
  issueFormatter(error.issue).issues.slice(0, MAX_ISSUES).map((issue) => ({
    message: issue.message,
    path: (issue.path ?? []).map((segment) => {
      const key = typeof segment === "object" && segment !== null ? segment.key : segment
      return typeof key === "number" ? key : String(key)
    }),
  }))

/**
 * Input with more values than this reports only its first issue. Collecting
 * every issue costs time and memory per value, so a hostile payload of
 * 500k bad items would otherwise stall the server on each request.
 */
const MAX_VALUES_FOR_ALL_ISSUES = 1000

/** True when `raw` holds at most `limit` values. Stops counting at the limit. */
const hasAtMostValues = (raw: unknown, limit: number): boolean => {
  let budget = limit
  const stack: Array<unknown> = [raw]
  while (stack.length > 0) {
    const value = stack.pop()
    if (--budget < 0) return false
    if (isFormData(value)) {
      for (const _ of value.keys()) if (--budget < 0) return false
    } else if (Array.isArray(value)) {
      if (value.length > budget) return false
      stack.push(...value)
    } else if (typeof value === "object" && value !== null && !(value instanceof Blob)) {
      const values = Object.values(value)
      if (values.length > budget) return false
      stack.push(...values)
    }
  }
  return true
}

/**
 * Decodes with one codec into `InvalidInputFailure` on a mismatch. Built once
 * per entry point.
 */
const issueDecoder = (codec: Codec) => {
  const first = Schema.decodeUnknownEffect(codec, { errors: "first" })
  const all = Schema.decodeUnknownExit(codec, { errors: "all" })
  return (raw: unknown): Effect.Effect<unknown, InvalidInputFailure> =>
    Effect.mapError(first(raw), (error) => {
      if (!hasAtMostValues(raw, MAX_VALUES_FOR_ALL_ISSUES)) return new InvalidInputFailure(toIssues(error))
      const exit = all(raw)
      const every = Exit.isFailure(exit) ? firstFailure(exit.cause)?.value : undefined
      return new InvalidInputFailure(toIssues(every instanceof Schema.SchemaError ? every : error))
    })
}

/** Decodes an action input or a route body: FormData from strings, anything else as written. */
const inputDecoder = (schema: Codec) => {
  const data = issueDecoder(schema)
  const form = issueDecoder(Schema.fromFormData(fromStrings(schema)))
  return (raw: unknown): Effect.Effect<unknown, InvalidInputFailure> => (isFormData(raw) ? form : data)(raw)
}

/**
 * The declared fields of a failure, read by key. A spread would miss
 * `message` and `cause`, which Error keeps non-enumerable.
 */
const pickFields = (value: unknown, fields: Schema.Struct.Fields): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  if (typeof value !== "object" || value === null) return out
  for (const name of Object.keys(fields)) {
    if (name in value) out[name] = (value as Record<string, unknown>)[name]
  }
  return out
}

/** What a call may do: render, or also write cookies and the cache, or also shape an action's response. */
type Scope = "render" | "route" | "action"

/**
 * Adds the request services for one call in a single context update. Each
 * `provideService` is its own update, about 0.4 µs per request, and merging a
 * prebuilt context costs more than adding to the fiber's.
 * `Seam.after` needs the slot, so they are built once the slot is known.
 */
const withRequestServices = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  scope: Scope,
  snap: Snapshot,
  slot: Runtime.Slot,
): Effect.Effect<A, E, unknown> =>
  Effect.updateContext(effect as Effect.Effect<A, E, unknown>, (context: Context.Context<unknown>): Context.Context<unknown> => {
    let services = Context.add(context, RequestContext, liveRequestContext(snap, scheduleAfter(snap, slot)))
    if (scope === "render") return services
    services = Context.add(Context.add(services, CookieWriter, liveCookieWriter(snap)), CacheWriter, liveCacheWriter(snap))
    return scope === "action" ? Context.add(services, ActionResponse, liveActionResponse(snap)) : services
  })

/** Runs a call on its slot, with the request services for its scope. */
const runExit = <A, E, R>(
  key: string,
  snap: Snapshot,
  effect: Effect.Effect<A, E, R>,
  scope: Scope = "render",
): Promise<Exit.Exit<A, unknown>> =>
  Runtime.withSlot(key, (slot, runtime) =>
    runtime.runPromiseExit(
      withRequestServices(effect, scope, snap, slot),
    ))

const runOrThrow = async <A, E, R>(key: string, snap: Snapshot, effect: Effect.Effect<A, E, R>): Promise<A> => {
  const exit = await runExit(key, snap, effect)
  if (Exit.isSuccess(exit)) return exit.value
  return throwFailure(exit.cause)
}

/** @internal */
export const makeApp = <R, ER>(key: string): App<R, ER> => {
  const page = (
    optionsOrHandler: PageOptions | Handler<any, ReactNode, unknown, unknown>,
    maybeHandler?: Handler<any, ReactNode, unknown, unknown>,
  ) => {
    const [options, handler] = maybeHandler === undefined
      ? [{} as PageOptions, optionsOrHandler as Handler<any, ReactNode, unknown, unknown>]
      : [optionsOrHandler as PageOptions, maybeHandler]
    const decodeParams = paramsDecoder(options.params, "params")
    const decodeSearch = paramsDecoder(options.searchParams, "searchParams")
    return async (props: NextPageProps): Promise<ReactNode> => {
      const snap = snapshot()
      const rawParams = options.params === undefined ? undefined : await props.params
      const rawSearch = options.searchParams === undefined ? undefined : await props.searchParams
      const program = Effect.gen(function*() {
        const params = options.params === undefined ? undefined : yield* decodeParams(rawParams ?? {})
        const searchParams = options.searchParams === undefined
          ? undefined
          : yield* decodeSearch(rawSearch ?? {})
        return yield* toEffect(handler, { params, searchParams })
      }).pipe(observe("page", { key, span: "seam.page" }))
      return runOrThrow(key, snap, program)
    }
  }

  const layout = (
    optionsOrHandler: LayoutOptions | Handler<any, ReactNode, unknown, unknown>,
    maybeHandler?: Handler<any, ReactNode, unknown, unknown>,
  ) => {
    const [options, handler] = maybeHandler === undefined
      ? [{} as LayoutOptions, optionsOrHandler as Handler<any, ReactNode, unknown, unknown>]
      : [optionsOrHandler as LayoutOptions, maybeHandler]
    const decodeParams = paramsDecoder(options.params, "params")
    const slots = (options.slots ?? []).filter((name) => name !== "params" && name !== "children")
    return async (props: NextLayoutProps): Promise<ReactNode> => {
      const snap = snapshot()
      const rawParams = options.params === undefined ? undefined : await props.params
      const program = Effect.gen(function*() {
        const params = options.params === undefined ? undefined : yield* decodeParams(rawParams ?? {})
        const layoutProps: Record<string, unknown> = { params, children: props.children }
        for (const name of slots) layoutProps[name] = props[name]
        return yield* toEffect(handler, layoutProps)
      }).pipe(observe("layout", { key, span: "seam.layout" }))
      return runOrThrow(key, snap, program)
    }
  }

  const action = (
    optionsOrHandler: ActionOptions | Handler<any, unknown, unknown, unknown>,
    maybeHandler?: Handler<any, unknown, unknown, unknown>,
  ) => {
    const [options, handler] = maybeHandler === undefined
      ? [{} as ActionOptions, optionsOrHandler as Handler<any, unknown, unknown, unknown>]
      : [optionsOrHandler as ActionOptions, maybeHandler]
    const declared = (options.errors ?? []).map((schema) => ({ fields: schema.fields, struct: Schema.Struct(schema.fields) }))
    if (Runtime.currentMode() === "development") {
      for (const { fields } of declared) {
        const warning = openFieldWarning(fields)
        if (warning !== undefined) console.warn(warning)
      }
    }
    /** The declared error a failure matches, by its fields. */
    const matchDeclared = (value: unknown) =>
      declared.find(({ fields, struct }) => Schema.is(struct)(pickFields(value, fields)))
    /** Bad input and declared errors become a Failure value, so they are not reported. */
    const expected = (cause: Cause.Cause<unknown>): boolean => {
      const failed = firstFailure(cause)
      return failed !== undefined && (failed.value instanceof InvalidInputFailure || matchDeclared(failed.value) !== undefined)
    }
    const decodeInput = options.input === undefined ? undefined : inputDecoder(options.input)
    return async (...args: ReadonlyArray<unknown>): Promise<ActionResult.ActionResult<unknown, unknown>> => {
      const snap = snapshot()
      const raw = pickInput(args)
      const body = Effect.gen(function*() {
        const input = decodeInput === undefined ? undefined : yield* decodeInput(raw)
        const value = yield* toEffect(handler, input)
        if (options.output !== undefined) return yield* Effect.orDie(Schema.encodeUnknownEffect(options.output)(value))
        if (Runtime.currentMode() === "development") {
          const found = findUnsendable(value)
          if (found !== undefined) return yield* Effect.die(new Error(unsendableMessage(found)))
        }
        return value
      })
      // The caller's trace matters only to a tracer backend, so the header is read only then.
      // An action called outside a request, as in a unit test, has no headers and no caller trace.
      const program = whenTracing((tracing) =>
        Effect.gen(function*() {
          const traceparent = tracing
            ? yield* (yield* RequestContext).headers.pipe(
              Effect.map((headers) => headers.get("traceparent")),
              Effect.catchCause(() => Effect.succeed(null)),
            )
            : null
          return yield* observe("action", { key, span: () => ({ name: "seam.action", parent: parentFrom(traceparent) }), expected })(body)
        })
      )
      const exit = await runExit(key, snap, program, "action")
      if (Exit.isSuccess(exit)) return ActionResult.success(exit.value)
      const nav = findNavigation(exit.cause)
      if (nav) navigate(nav)
      rethrowNextErrors(exit.cause)
      const failed = firstFailure(exit.cause)
      if (failed !== undefined) {
        if (failed.value instanceof InvalidInputFailure) {
          return dropped(args, ActionResult.failure({ _tag: "InvalidInput", issues: failed.value.issues }))
        }
        const match = matchDeclared(failed.value)
        if (match !== undefined) {
          const encoded = await Effect.runPromiseExit(
            Schema.encodeUnknownEffect(match.struct)(pickFields(failed.value, match.fields)) as Effect.Effect<
              unknown,
              Schema.SchemaError
            >,
          )
          if (Exit.isSuccess(encoded)) return dropped(args, ActionResult.failure(encoded.value))
        }
      }
      throw toThrowable(exit.cause)
    }
  }

  const route = (
    optionsOrHandler: RouteOptions | Effect.Effect<Response, unknown, unknown> | RouteFn,
    maybeHandler?: Effect.Effect<Response, unknown, unknown> | RouteFn,
  ) => {
    const isOptions = maybeHandler !== undefined
    const options = (isOptions ? optionsOrHandler : {}) as RouteOptions
    const handler = (isOptions ? maybeHandler : optionsOrHandler) as Effect.Effect<Response, unknown, unknown> | RouteFn
    const decodeParams = paramsDecoder(options.params, "params")
    const decodeSearch = options.searchParams === undefined ? undefined : issueDecoder(fromStrings(options.searchParams))
    const decodeBody = options.body === undefined ? undefined : inputDecoder(options.body)
    const maxBodySize = options.maxBodySize ?? Body.DEFAULT_MAX_BODY_SIZE
    // NaN passes every size check, so a cap read from an unset env var would turn the cap off.
    if (typeof maxBodySize !== "number" || !Number.isFinite(maxBodySize) || maxBodySize < 0) {
      throw new Error(`seam: maxBodySize must be a finite number of bytes, zero or more. Got ${String(maxBodySize)}.`)
    }
    const readBody = (request: Request): Effect.Effect<unknown, RouteInputFailure> =>
      Effect.flatMap(Effect.promise(() => Body.readBody(request, maxBodySize)), (read) => {
        switch (read._tag) {
          case "Parsed":
            return Effect.mapError(decodeBody!(read.value), refuse)
          case "TooLarge":
            return Effect.fail(new RouteInputFailure(new Response("Payload Too Large", { status: 413 })))
          case "Unsupported":
            return Effect.fail(new RouteInputFailure(new Response("Unsupported Media Type", { status: 415 })))
          case "CrossSite":
            return Effect.fail(new RouteInputFailure(new Response("Forbidden", { status: 403 })))
          case "Malformed":
            return Effect.fail(new RouteInputFailure(invalidInputResponse([{ message: read.message, path: [] }])))
        }
      })
    return async (request: Request, context?: NextRouteContext): Promise<Response> => {
      const snap = snapshot()
      const rawParams = await context?.params
      // False when the program never ran, such as when the app layer fails to build.
      let ran = false
      const program = Effect.gen(function*() {
        ran = true
        const params = yield* decodeParams(rawParams ?? {})
        const searchParams = decodeSearch === undefined
          ? undefined
          : yield* Effect.mapError(decodeSearch(Body.searchRecord(request.url)), refuse)
        const body = decodeBody === undefined ? undefined : yield* readBody(request)
        return yield* (Effect.isEffect(handler)
          ? handler
          : Effect.suspend(() => handler(request, { params, searchParams, body })))
      }).pipe(
        Effect.catchIf((error): error is RouteInputFailure => error instanceof RouteInputFailure, (refused) =>
          Effect.succeed(refused.response)),
        observe("route", { key,
          span: () => {
            const path = new URL(request.url).pathname
            const pattern = routeKey(path, rawParams)
            return {
              name: `${request.method} ${pattern}`,
              kind: "server",
              attributes: { "http.request.method": request.method, "url.path": path, "http.route": pattern },
              parent: parentFrom(request.headers.get("traceparent")),
            }
          },
          annotations: { "seam.entry": "route", "http.request.method": request.method },
          log: true,
        }),
      )
      const exit = await Runtime.withSlot(key, async (slot, runtime) => {
        const exit = await runtime.runPromiseExit(
          withRequestServices(program, "route", snap, slot),
          { signal: request.signal },
        )
        return Exit.isSuccess(exit) ? Exit.succeed(Runtime.holdForBody(slot, exit.value, undefined, request)) : exit
      })
      if (Exit.isSuccess(exit)) return exit.value
      const nav = findNavigation(exit.cause)
      if (nav) return navigationResponse(nav)
      rethrowNextErrors(exit.cause)
      // The program logged its own failure through the app logger. One that
      // never ran has no app logger to use.
      if (!ran) console.error(Cause.pretty(exit.cause))
      if (request.signal.aborted) return new Response(null, { status: 499 })
      return new Response("Internal Server Error", { status: 500 })
    }
  }

  const component = (handler: Handler<unknown, ReactNode, unknown, unknown>) => (props: unknown): Promise<ReactNode> => {
    const snap = snapshot()
    return runOrThrow(
      key,
      snap,
      toEffect(handler, props).pipe(
        observe("component", { key, span: "seam.component" }),
      ),
    )
  }

  const run = <A, E, R2>(effect: Effect.Effect<A, E, R2>): Promise<A> => {
    const snap = snapshot()
    return runOrThrow(
      key,
      snap,
      effect.pipe(observe("run", { key, span: "seam.run" })),
    )
  }

  const fn = (
    optionsOrHandler: PageOptions | ((...args: ReadonlyArray<unknown>) => Effect.Effect<unknown, unknown, unknown>),
    maybeHandler?: (props: unknown, ...rest: ReadonlyArray<unknown>) => Effect.Effect<unknown, unknown, unknown>,
  ) => {
    if (typeof optionsOrHandler === "function") {
      const handler = optionsOrHandler
      return (...args: ReadonlyArray<unknown>): Promise<unknown> => {
        const snap = snapshot()
        return runOrThrow(
          key,
          snap,
          Effect.suspend(() => handler(...args)).pipe(
            observe("fn", { key, span: "seam.fn" }),
          ),
        )
      }
    }
    const options = optionsOrHandler
    const handler = maybeHandler!
    const decodeParams = paramsDecoder(options.params, "params")
    const decodeSearch = paramsDecoder(options.searchParams, "searchParams")
    return async (props: NextFnProps, ...rest: ReadonlyArray<unknown>): Promise<unknown> => {
      const snap = snapshot()
      const rawParams = options.params === undefined ? undefined : await props.params
      const rawSearch = options.searchParams === undefined ? undefined : await props.searchParams
      const program = Effect.gen(function*() {
        const params = options.params === undefined ? undefined : yield* decodeParams(rawParams ?? {})
        const searchParams = options.searchParams === undefined ? undefined : yield* decodeSearch(rawSearch ?? {})
        return yield* handler({ ...props, params, searchParams }, ...rest)
      })
      return runOrThrow(
        key,
        snap,
        program.pipe(observe("fn", { key, span: "seam.fn" })),
      )
    }
  }

  return {
    key,
    page,
    layout,
    action,
    route,
    component,
    api: <E, RA>(routes: Layer.Layer<never, E, RA>) => mountApi(key, routes),
    run,
    fn,
  } as unknown as App<R, ER>
}

type RouteFn = (request: Request, context: RouteContext<unknown, unknown, unknown>) => Effect.Effect<Response, unknown, unknown>

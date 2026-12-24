/**
 * The App: every Next.js entry point as an Effect on one runtime.
 *
 * @since 0.1.0
 */
import { Cause, Context, Duration, Effect, Exit, type FileSystem, type Layer, type Path, Schema } from "effect"
import type { Etag, HttpPlatform, HttpRouter } from "effect/http"
import type { ReactNode } from "react"
import * as ActionResult from "./ActionResult.ts"
import { scheduleAfter } from "./After.ts"
import { ActionResponse, CacheWriter, liveActionResponse, liveCacheWriter } from "./Cache.ts"
import { prerendering } from "./internal/host.ts"
import { mountApi, routeKey } from "./internal/api.ts"
import * as Body from "./internal/body.ts"
import * as Decode from "./internal/decode.ts"
import { type DurationOption, readDuration } from "./internal/duration.ts"
import { observe, parentFrom, whenTracing } from "./internal/observe.ts"
import { findNavigation, isControlFlow, navigationResponse, rethrowNextErrors, throwFailure } from "./internal/exit.ts"
import * as Runtime from "./internal/runtime.ts"
import { findUnsendable, openFieldWarning, unsendableMessage } from "./internal/sendable.ts"
import * as Nav from "./Nav.ts"
import type { Method, NextFnProps, NextLayoutProps, NextPageProps, NextRouteContext, RouteExport } from "./internal/exports.ts"
import { type Snapshot, snapshot } from "./internal/snapshot.ts"
import { CookieWriter, liveCookieWriter, liveRequestContext, RequestContext } from "./Request.ts"

/**
 * Any schema that decodes and encodes without services.
 *
 * @since 0.1.0
 */
export type Codec = Decode.Codec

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
 * Options for `App.dispose`.
 *
 * @since 0.2.1
 */
export interface DisposeOptions {
  /** How long to wait for open work before running the finalizers anyway. An Effect duration, such as `"10 seconds"`. */
  readonly timeout?: DurationOption | undefined
}

/**
 * Options for `App.route`.
 *
 * @since 0.2.0
 */
export interface RouteOptions {
  /** Decodes route params. A param that fails the schema answers 404. */
  readonly params?: Codec | undefined
  /** Decodes the query. A mismatch answers 400 with `InvalidInput`. A single value fills an array field. */
  readonly searchParams?: Codec | undefined
  /**
   * Decodes the body: JSON as written, or a form from strings, like an action
   * input. A mismatch or malformed body answers 400 with `InvalidInput`. A
   * non-empty body with no content type, or another type, answers 415. An
   * empty body decodes as `undefined`. A form whose
   * `Origin` is another site answers 403, as Next.js checks for actions. The
   * raw request body is consumed.
   */
  readonly body?: Codec | undefined
  /**
   * The body size cap in bytes, checked while reading. Over it answers 413.
   * Default 1 MiB. Anything but a finite number, zero or more, throws when the
   * route is defined.
   */
  readonly maxBodySize?: number | undefined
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
 * The services each kind of entry point provides, on top of the app's `R`.
 * `withRequestServices` adds the same sets at run time, by `Scope`.
 */
type InRender<R> = R | RequestContext
type InRoute<R> = InRender<R> | CookieWriter | CacheWriter
type InAction<R> = InRoute<R> | ActionResponse
/** The services a page or layout lacks, each with its own message below. */
type WriteServices = CookieWriter | CacheWriter | ActionResponse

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
  & ([Exclude<X, WriteServices>] extends [never] ? unknown
    : { readonly "seam: the app layer does not provide": Exclude<X, WriteServices> })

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
type RouteHandler<Ctx, E, R2, Allowed> =
  | Checked<Response, E, R2, Allowed>
  | ((request: Request, context: Ctx) => Checked<Response, E, R2, Allowed>)
type CheckedHandler<Props, A, E, R2, Allowed, Declared = unknown> =
  | Checked<A, E, R2, Allowed, Declared>
  | ((props: Props) => Checked<A, E, R2, Allowed, Declared>)

/**
 * A guard either succeeds or navigates, per SPEC D23. Any other error would
 * reach pages as a throw, actions as a Failure and routes as a 500, so the
 * guard has to choose: catch it, or make it a defect.
 */
type OnlyNavigation<E> = [Exclude<E, Nav.Navigation>] extends [never] ? unknown : {
  readonly "seam: a guard may fail only with a Nav navigation: catch this error, or hide it with Effect.orDie": Exclude<
    E,
    Nav.Navigation
  >
}
/** A guard's Effect, with both checks. It may use what every entry provides: the parent app's services and `RequestContext`. */
type Guard<A, E, R2, Allowed> = Effect.Effect<A, E, R2> & Needs<R2, Allowed> & OnlyNavigation<E>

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
export interface App<R> {
  /** The registry key. Two apps in one process need different keys. */
  readonly key: string

  /**
   * A derived app whose every entry runs a guard first, per SPEC D23. With a
   * service, the guard's value is provided as that service to every handler.
   * The guard fails only with a `Nav` navigation, such as
   * `Nav.redirect("/login")` for pages or `Nav.unauthorized` for routes. It
   * runs before any input is read. Derived apps chain, outer guard first.
   *
   * @example
   * // lib/app.ts
   * export const SignedIn = App.with(CurrentUser, Sessions.use((sessions) => sessions.current).pipe(
   *   Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
   * ))
   * // app/(signed-in)/jobs/page.tsx
   * export default SignedIn.page(Effect.fn(function*() {
   *   const user = yield* CurrentUser
   *   ...
   * }))
   *
   * @since 0.2.0
   */
  readonly with: {
    <E, R2>(check: Guard<unknown, E, R2, InRender<R>>): GuardedApp<R>
    <I, S, E, R2>(service: Context.Key<I, S>, make: Guard<NoInfer<S>, E, R2, InRender<R>>): GuardedApp<R | I>
  }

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
      handler: CheckedHandler<PageProps<undefined, undefined>, A, E, R2, InRender<R>>,
    ): (props: NextPageProps) => Promise<ReactNode>
    <const O extends PageOptions, A extends ReactNode, E, R2>(
      options: O,
      handler: CheckedHandler<PageProps<DeclaredParamsOf<O>, SearchOf<O>>, A, E, R2, InRender<R>>,
    ): (props: NextPageProps) => Promise<ReactNode>
  }

  /** A layout. Returns the default export for `layout.tsx`. */
  readonly layout: {
    <A extends ReactNode, E, R2>(
      handler: CheckedHandler<LayoutProps<undefined>, A, E, R2, InRender<R>>,
    ): (props: NextLayoutProps) => Promise<ReactNode>
    <const O extends LayoutOptions, A extends ReactNode, E, R2>(
      options: O,
      handler: CheckedHandler<LayoutProps<DeclaredParamsOf<O>> & SlotsOf<O>, A, E, R2, InRender<R>>,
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
      handler: CheckedHandler<void, A, E, R2, InAction<R>, never>,
    ): Action<void, A, never>
    <const O extends ActionOptions, A, E, R2>(
      options: O,
      handler: CheckedHandler<
        InputOf<O>,
        ReturnOf<O, A>,
        E,
        R2,
        InAction<R>,
        DeclaredErrorOf<O>
      >,
    ): Action<InputEncodedOf<O>, ValueOf<O, A>, ErrorOf<O>>
  }

  /**
   * A route handler. Export it as `GET`, `POST` and so on from `route.ts`.
   * The request's abort signal interrupts the Effect.
   */
  readonly route: {
    <E, R2>(handler: RouteHandler<RouteContext<RawParams>, E, R2, InRoute<R>>): RouteExport
    <const O extends RouteOptions, E, R2>(
      options: O,
      handler: RouteHandler<RouteContext<ParamsOf<O>, SearchOf<O>, BodyOf<O>>, E, R2, InRoute<R>>,
    ): RouteExport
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
  ) => Record<Method, RouteExport>

  /** Runs an Effect on the app runtime with page semantics. For scripts and one-off server code. */
  readonly run: <A, E, R2>(effect: Checked<A, E, R2, InRender<R>>) => Promise<A>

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
   *
   * @since 0.2.0
   */
  readonly component: {
    <A extends ReactNode, E, R2>(
      handler: Checked<A, E, R2, InRender<R>>,
    ): (props: {}) => Promise<ReactNode>
    <P, A extends ReactNode, E, R2>(
      handler: (props: P) => Checked<A, E, R2, InRender<R>>,
    ): (props: P) => Promise<ReactNode>
  }

  /**
   * Wraps any async server export, such as `generateMetadata` or
   * `generateStaticParams`, with page semantics.
   */
  readonly fn: {
    <Args extends ReadonlyArray<unknown>, A, E, R2>(
      handler: (...args: Args) => Checked<A, E, R2, InRender<R>>,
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
      handler: (props: PageProps<DeclaredParamsOf<O>, SearchOf<O>>, ...rest: Rest) => Checked<A, E, R2, InRender<R>>,
    ): (props: NextFnProps, ...rest: Rest) => Promise<A>
  }

  /**
   * Builds the app layer now, instead of on the first request. Resolves once
   * it is built, and rejects with the layer's error. Call it from `register`
   * in `instrumentation.ts`, so the server fails at boot when a service cannot
   * start, and the first request does not wait for the build. A failed build
   * is retried by the next call, as on a request.
   *
   * @example
   * // instrumentation.ts
   * export async function register() {
   *   if (process.env.NEXT_RUNTIME === "nodejs") {
   *     const { App } = await import("./lib/app")
   *     await App.ready()
   *   }
   * }
   *
   * @since 0.3.0
   */
  readonly ready: () => Promise<void>

  /**
   * Shuts the app down: refuses new calls, waits for in-flight calls, held
   * response bodies and `Seam.after` tasks, then runs the layer's finalizers.
   * Resolves once they ran. Calls that start after it fail, and a route
   * answers 503. For a graceful
   * shutdown under `NEXT_MANUAL_SIG_HANDLE`, call it from a signal handler
   * registered in `instrumentation.ts`.
   *
   * With `timeout`, work still running once it passes, such as a long poll,
   * is interrupted and the finalizers run then. Without one, a call that
   * never ends keeps it waiting.
   *
   * @example
   * process.once("SIGTERM", () => void App.dispose({ timeout: "10 seconds" }).finally(() => process.exit(0)))
   *
   * @since 0.2.0
   */
  readonly dispose: (options?: DisposeOptions) => Promise<void>
}

/**
 * What `App.with` returns: the same app with a guard in front of every entry.
 * It has no `api`, because an `HttpApi` has its own middleware. It has no
 * `ready` or `dispose` either: the runtime is the base app's.
 *
 * @since 0.2.0
 */
export interface GuardedApp<R> extends Omit<App<R>, "api" | "ready" | "dispose"> {}

/** Runs an app's guards around an entry's Effect. The base app has none. */
type Guards = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, unknown, unknown>
const unguarded: Guards = (effect) => effect

/**
 * The types let a guard fail only with a navigation. A wrongly typed service
 * could still fail otherwise at run time, so that becomes a defect: it must
 * never reach an action's declared errors as a value.
 */
const onlyNavigation = <A, R>(guard: Effect.Effect<A, unknown, R>): Effect.Effect<A, unknown, R> =>
  Effect.catch(guard, (error) => Nav.isNavigation(error) ? Effect.fail(error) : Effect.die(error))

const toEffect = <Props, A, E, R>(handler: Handler<Props, A, E, R>, props: Props): Effect.Effect<A, E, R> =>
  Effect.isEffect(handler) ? handler : Effect.suspend(() => handler(props))

/** What `useActionState` passes before the form: nothing yet, or the last result. */
const isActionState = (u: unknown): boolean =>
  u === null || u === undefined ||
  (typeof u === "object" && "_tag" in u && (u._tag === "Idle" || u._tag === "Success" || u._tag === "Failure"))

/**
 * The input among an action's arguments: the form when the last one is a form,
 * else the first. React passes the form last, after the state of a
 * `useActionState` call. Arguments bound with `.bind` come before both, and
 * are dropped, so in dev that is said.
 */
const pickInput = (args: ReadonlyArray<unknown>): unknown => {
  const last = args.at(-1)
  const isForm = Decode.isFormData(last)
  if (args.length > 1 && Runtime.currentMode() === "development") {
    if (!isForm) {
      console.warn(
        `seam: an action got ${args.length} arguments and no FormData, and reads only the first. ` +
          "Arguments bound with .bind are not supported. Pass one object with every value instead.",
      )
    } else if (args.length > 2 || !isActionState(args[0])) {
      console.warn(
        "seam: an action got an argument before its FormData that is not an action state, and dropped it. " +
          "Arguments bound with .bind are not supported. Send the value as a hidden field instead.",
      )
    }
  }
  return isForm ? last : args[0]
}

/**
 * A plain `<form action={action}>` post ignores the result, so in dev, say so
 * when that result is a Failure the user would never see.
 */
const dropped = <F extends ActionResult.ActionResult<unknown, unknown>>(args: ReadonlyArray<unknown>, result: F): F => {
  if (args.length === 1 && Decode.isFormData(args[0]) && Runtime.currentMode() === "development" && result._tag === "Failure") {
    const tag = (result.error as { readonly _tag?: unknown } | null)?._tag
    console.warn(
      `seam: a plain <form action> dropped a Failure (${String(tag)}). The browser never sees it. ` +
        "Use useActionState to show it.",
    )
  }
  return result
}

/** A route request whose query or body seam refused before the handler ran. Internal, like InvalidInputFailure. */
class RouteInputFailure {
  constructor(readonly response: Response) {}
}

const invalidInputResponse = (issues: ReadonlyArray<ActionResult.Issue>): Response =>
  Response.json({ _tag: "InvalidInput", issues }, { status: 400 })

const refuse = (failure: Decode.InvalidInputFailure): RouteInputFailure =>
  new RouteInputFailure(invalidInputResponse(failure.issues))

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

/**
 * The answer to a route that failed: the navigation's response, Next's
 * control flow rethrown, 499 when the client left, else 500. The program
 * logged its own failure through the app logger. One that never ran, such as
 * when the app layer fails to build, has no app logger, so it goes to stderr.
 */
const failureResponse = (
  cause: Cause.Cause<unknown>,
  request: Request,
  slot: Runtime.Slot,
  ran: boolean,
): Response => {
  const nav = findNavigation(cause)
  if (nav) return navigationResponse(nav, request)
  rethrowNextErrors(cause)
  // App.dispose's timeout cut the call off, so it answers like a call that came after.
  if (Runtime.ending(slot).aborted && !request.signal.aborted && Cause.hasInterruptsOnly(cause)) {
    return Runtime.serviceUnavailable()
  }
  if (!ran) console.error(Cause.pretty(cause))
  if (request.signal.aborted) return new Response(null, { status: 499 })
  return new Response("Internal Server Error", { status: 500 })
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

/** An entry point's two call shapes: `(handler)` or `(options, handler)`. */
const split = <O, H>(optionsOrHandler: O | H, maybeHandler: H | undefined): readonly [O, H] =>
  maybeHandler === undefined ? [{} as O, optionsOrHandler as H] : [optionsOrHandler as O, maybeHandler]

/**
 * The `params` and `searchParams` an entry point declares, per SPEC D11. Each
 * is awaited only when declared, since awaiting one makes the segment
 * dynamic. The returned Effect decodes them, and a mismatch renders
 * not-found. An undeclared one is `undefined`. `prepare` runs on the raw
 * params first: pages and layouts get theirs percent-encoded.
 */
const declaredProps = (
  options: { readonly params?: Codec | undefined; readonly searchParams?: Codec | undefined },
  prepare: (params: unknown) => unknown = (params) => params,
) => {
  const decodeParams = Decode.paramsDecoder(options.params, "params")
  const decodeSearch = Decode.paramsDecoder(options.searchParams, "searchParams")
  return async (props: { readonly params?: unknown; readonly searchParams?: Promise<unknown> | undefined }) => {
    const rawParams = options.params === undefined ? undefined : await props.params
    const rawSearch = options.searchParams === undefined ? undefined : await props.searchParams
    return Effect.gen(function*() {
      const params = options.params === undefined ? undefined : yield* decodeParams(prepare(rawParams ?? {}))
      const searchParams = options.searchParams === undefined ? undefined : yield* decodeSearch(rawSearch ?? {})
      return { params, searchParams }
    })
  }
}

/**
 * Runs an entry point that takes Next's props: the snapshot first, before any
 * await, then the declared props, then the handler on what they decode to.
 */
const withDeclared = async <P, D, A>(
  render: (snap: Snapshot, effect: Effect.Effect<A, unknown, unknown>) => Promise<A>,
  declared: (props: P) => Promise<Effect.Effect<D, unknown>>,
  props: P,
  handle: (decoded: D) => Effect.Effect<A, unknown, unknown>,
): Promise<A> => {
  const snap = snapshot()
  return render(snap, Effect.flatMap(await declared(props), handle))
}

/**
 * The request's path, for a route's span. Next.js counts `request.url` as
 * request data, and a read while it prerenders a GET route makes the route
 * dynamic. `nextUrl.pathname` is not request data, so it is read instead
 * when the request has one.
 */
const pathOf = (request: Request): string =>
  (request as { readonly nextUrl?: { readonly pathname: string } }).nextUrl?.pathname ?? new URL(request.url).pathname

/** Milliseconds for `setTimeout`, which fires at once past 2^31 - 1. An infinite timeout means no deadline. */
const timeoutMillis = (timeout: DisposeOptions["timeout"]): number | undefined => {
  if (timeout === undefined) return undefined
  const duration = readDuration(timeout)
  if (duration === undefined) {
    throw new Error(`seam: the dispose timeout must be a duration such as "10 seconds". Got ${String(timeout)}.`)
  }
  const ms = Duration.toMillis(duration)
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), 2 ** 31 - 1) : undefined
}

/** @internal */
export const makeApp = <R>(key: string, guards: Guards = unguarded): App<R> => {
  /**
   * The runner for an entry point that renders: its span and failure report,
   * then Next's behavior for a failure. Take the snapshot before any await.
   */
  const renderer = (entry: "page" | "layout" | "component" | "fn" | "run") => {
    const observed = observe(entry, { key, span: `seam.${entry}` })
    return async <A, E, R2>(snap: Snapshot, effect: Effect.Effect<A, E, R2>): Promise<A> => {
      const exit = await runExit(key, snap, observed(guards(effect)))
      return Exit.isSuccess(exit) ? exit.value : throwFailure(exit.cause)
    }
  }
  const renderPage = renderer("page")
  const renderLayout = renderer("layout")
  const renderComponent = renderer("component")
  const renderFn = renderer("fn")
  const renderRun = renderer("run")

  const page = (
    optionsOrHandler: PageOptions | Handler<any, ReactNode, unknown, unknown>,
    maybeHandler?: Handler<any, ReactNode, unknown, unknown>,
  ) => {
    const [options, handler] = split<PageOptions, Handler<any, ReactNode, unknown, unknown>>(optionsOrHandler, maybeHandler)
    const declared = declaredProps(options, Decode.decodeSegments)
    return (props: NextPageProps): Promise<ReactNode> =>
      withDeclared(renderPage<ReactNode, unknown, unknown>, declared, props, (pageProps) => toEffect(handler, pageProps))
  }

  const layout = (
    optionsOrHandler: LayoutOptions | Handler<any, ReactNode, unknown, unknown>,
    maybeHandler?: Handler<any, ReactNode, unknown, unknown>,
  ) => {
    const [options, handler] = split<LayoutOptions, Handler<any, ReactNode, unknown, unknown>>(optionsOrHandler, maybeHandler)
    const declared = declaredProps({ params: options.params }, Decode.decodeSegments)
    const slots = (options.slots ?? []).filter((name) => name !== "params" && name !== "children")
    return (props: NextLayoutProps): Promise<ReactNode> =>
      withDeclared(renderLayout<ReactNode, unknown, unknown>, declared, props, ({ params }) => {
        const layoutProps: Record<string, unknown> = { params, children: props.children }
        for (const name of slots) layoutProps[name] = props[name]
        return toEffect(handler, layoutProps)
      })
  }

  const action = (
    optionsOrHandler: ActionOptions | Handler<any, unknown, unknown, unknown>,
    maybeHandler?: Handler<any, unknown, unknown, unknown>,
  ) => {
    const [options, handler] = split<ActionOptions, Handler<any, unknown, unknown, unknown>>(optionsOrHandler, maybeHandler)
    // Built once per action, like the decoders.
    const declared = (options.errors ?? []).map((schema) => {
      const struct = Schema.Struct(schema.fields)
      return {
        fields: schema.fields,
        is: Schema.is(struct),
        encode: Schema.encodeUnknownEffect(struct) as (value: unknown) => Effect.Effect<unknown, Schema.SchemaError>,
      }
    })
    const encodeOutput = options.output === undefined ? undefined : Schema.encodeUnknownEffect(options.output)
    if (Runtime.currentMode() === "development") {
      for (const { fields } of declared) {
        const warning = openFieldWarning(fields)
        if (warning !== undefined) console.warn(warning)
      }
    }
    /**
     * Bad input and declared errors become a Failure value inside the observed
     * program, so they end the span cleanly and are never reported. Anything
     * else, a defect beside them included, stays a failure. So does a declared
     * error that fails to encode, which is then reported like any fault.
     */
    const toResult = (cause: Cause.Cause<unknown>): Effect.Effect<ActionResult.Failure<unknown>, unknown> => {
      const reasons = cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
      const only = reasons.length === 1 ? reasons[0]! : undefined
      if (only === undefined || !Cause.isFailReason(only) || isControlFlow(only.error)) return Effect.failCause(cause)
      const error = only.error
      if (error instanceof Decode.InvalidInputFailure) {
        return Effect.succeed(ActionResult.failure({ _tag: "InvalidInput", issues: error.issues }))
      }
      const match = declared.find(({ fields, is }) => is(pickFields(error, fields)))
      if (match === undefined) return Effect.failCause(cause)
      return match.encode(pickFields(error, match.fields)).pipe(
        Effect.map(ActionResult.failure),
        Effect.mapError((issue) =>
          new Error(`seam: the declared error ${String((error as { _tag?: unknown })._tag)} failed to encode.`, { cause: issue })
        ),
        Effect.orDie,
      )
    }
    const decodeInput = options.input === undefined ? undefined : Decode.inputDecoder(options.input)
    return async (...args: ReadonlyArray<unknown>): Promise<ActionResult.ActionResult<unknown, unknown>> => {
      const snap = snapshot()
      const raw = pickInput(args)
      const body = Effect.gen(function*() {
        const input = decodeInput === undefined ? undefined : yield* decodeInput(raw)
        const value = yield* toEffect(handler, input)
        if (encodeOutput !== undefined) return yield* Effect.orDie(encodeOutput(value))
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
          // Guards run before the input decodes, so an anonymous caller never sees InvalidInput.
          const result = Effect.catchCause(Effect.map(guards(body), ActionResult.success), toResult)
          return yield* observe("action", { key, span: () => ({ name: "seam.action", parent: parentFrom(traceparent) }) })(result)
        })
      )
      const exit = await runExit(key, snap, program, "action")
      return Exit.isSuccess(exit) ? dropped(args, exit.value) : throwFailure(exit.cause)
    }
  }

  const route = (
    optionsOrHandler: RouteOptions | Effect.Effect<Response, unknown, unknown> | RouteFn,
    maybeHandler?: Effect.Effect<Response, unknown, unknown> | RouteFn,
  ) => {
    const [options, handler] = split<RouteOptions, Effect.Effect<Response, unknown, unknown> | RouteFn>(optionsOrHandler, maybeHandler)
    const decodeParams = Decode.paramsDecoder(options.params, "params")
    const decodeSearch = options.searchParams === undefined ? undefined : Decode.queryDecoder(options.searchParams)
    const decodeBody = options.body === undefined ? undefined : Decode.inputDecoder(options.body)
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
      let ending: AbortSignal | undefined
      const decodeAndHandle = Effect.gen(function*() {
        const params = yield* decodeParams(rawParams ?? {})
        const searchParams = decodeSearch === undefined
          ? undefined
          : yield* Effect.mapError(decodeSearch(Body.searchRecord(request.url)), refuse)
        const body = decodeBody === undefined ? undefined : yield* readBody(request)
        const response = yield* (Effect.isEffect(handler)
          ? handler
          : Effect.suspend(() => handler(request, { params, searchParams, body })))
        // Checked here, inside the span, so a response seam cannot send is logged and reported.
        const unsendable = Runtime.unsendableResponse(response)
        return unsendable === undefined ? response : yield* Effect.die(new Error(unsendable))
      })
      // Guards run before the query and body are read, so an anonymous caller gets the guard's answer.
      const program = Effect.suspend(() => {
        ran = true
        return guards(decodeAndHandle)
      }).pipe(
        Effect.catchIf((error): error is RouteInputFailure => error instanceof RouteInputFailure, (refused) =>
          Effect.succeed(refused.response)),
        observe("route", { key,
          span: () => {
            const path = pathOf(request)
            const pattern = routeKey(path, rawParams)
            return {
              name: `${request.method} ${pattern}`,
              kind: "server",
              attributes: { "http.request.method": request.method, "url.path": path, "http.route": pattern },
              // A prerender has no caller to continue a trace from. Next.js's
              // store for it is only reachable in the call's own context.
              parent: snap(prerendering) ? undefined : parentFrom(request.headers.get("traceparent")),
            }
          },
          annotations: { "seam.entry": "route", "http.request.method": request.method },
          mayInterrupt: () => request.signal.aborted || ending?.aborted === true,
          log: true,
        }),
      )
      const served = Runtime.withSlot(key, async (slot, runtime) => {
        ending = Runtime.ending(slot)
        const exit = await runtime.runPromiseExit(
          withRequestServices(program, "route", snap, slot),
          { signal: request.signal },
        )
        return Exit.isSuccess(exit)
          ? Runtime.holdForBody(slot, exit.value, undefined, request)
          : failureResponse(exit.cause, request, slot, ran)
      })
      // After App.dispose a route answers 503, where a page throws.
      return served.catch(Runtime.unavailable)
    }
  }

  const component = (handler: Handler<unknown, ReactNode, unknown, unknown>) => (props: unknown): Promise<ReactNode> =>
    renderComponent(snapshot(), toEffect(handler, props))

  const run = <A, E, R2>(effect: Effect.Effect<A, E, R2>): Promise<A> => renderRun(snapshot(), effect)

  type FnHandler = (...args: ReadonlyArray<any>) => Effect.Effect<unknown, unknown, unknown>
  const fn = (optionsOrHandler: PageOptions | FnHandler, maybeHandler?: FnHandler) => {
    const [options, handler] = split<PageOptions, FnHandler>(optionsOrHandler, maybeHandler)
    // Without options every argument passes through as is.
    if (maybeHandler === undefined) {
      return (...args: ReadonlyArray<unknown>): Promise<unknown> => renderFn(snapshot(), Effect.suspend(() => handler(...args)))
    }
    const declared = declaredProps(options)
    return (props: NextFnProps, ...rest: ReadonlyArray<unknown>): Promise<unknown> =>
      withDeclared(renderFn<unknown, unknown, unknown>, declared, props, (fnProps) => handler({ ...props, ...fnProps }, ...rest))
  }

  /** A guard with a service provides it. A check runs first and provides nothing. */
  const withGuard = (serviceOrCheck: unknown, make?: Effect.Effect<unknown, unknown, unknown>) => {
    const guard = onlyNavigation(make ?? serviceOrCheck as Effect.Effect<unknown, unknown, unknown>)
    const own: Guards = make === undefined
      ? (effect) => Effect.andThen(guard, effect)
      : (effect) => Effect.provideServiceEffect(effect, serviceOrCheck as Context.Key<unknown, unknown>, guard)
    const derived = makeApp<unknown>(key, (effect) => guards(own(effect))) as unknown as Record<string, unknown>
    delete derived.api
    delete derived.ready
    delete derived.dispose
    return derived
  }

  return {
    key,
    with: withGuard,
    page,
    layout,
    action,
    route,
    component,
    api: <E, RA>(routes: Layer.Layer<never, E, RA>) => mountApi(key, routes),
    run,
    fn,
    ready: () => Runtime.withSlot(key, (_slot, runtime) => runtime.runPromise(Effect.void)),
    dispose: (options?: DisposeOptions) => {
      // A timeout it cannot read rejects, rather than throwing in a signal handler.
      let timeout: number | undefined
      try {
        timeout = timeoutMillis(options?.timeout)
      } catch (error) {
        return Promise.reject(error)
      }
      return Runtime.dispose(key, timeout)
    },
  } as unknown as App<R>
}

type RouteFn = (request: Request, context: RouteContext<unknown, unknown, unknown>) => Effect.Effect<Response, unknown, unknown>

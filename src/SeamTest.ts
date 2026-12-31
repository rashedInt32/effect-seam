/**
 * Calls seam exports in a unit test, with a fake request and no Next.js
 * server. Import from `effect-seam/testing`.
 *
 * Each call runs with its own headers and cookie jar. `Seam.header` and
 * `Seam.cookie` read them, and `Seam.setCookie` writes the jar. Navigation
 * comes back as a value instead of Next.js's throw. A failure nobody handled
 * rejects, as it would in Next.js.
 *
 * @example
 * const outcome = await SeamTest.page(JobPage, { params: { id: "1" }, cookies: { session: "s1" } })
 * expect(outcome).toEqual({ _tag: "Rendered", node: expect.anything() })
 *
 * @since 0.2.0
 */
import type { ReactNode } from "react"
import type * as ActionResult from "./ActionResult.ts"
import type { Action, RawParams } from "./App.ts"
import type { LayoutExport, PageExport, ParamsRouteExport } from "./internal/exports.ts"
import { fakeRequest } from "./internal/fakeRequest.ts"
import { type CacheCall, isTestNavigation, type TestRequest, testRequests } from "./internal/testStore.ts"
import type { Navigation } from "./Nav.ts"

/**
 * The fake request. As in a real one, the cookies are the `cookie` header: a
 * header fills the jar, and `cookies` show in the header.
 *
 * @since 0.2.0
 */
export interface RequestInit {
  readonly headers?: Record<string, string> | Headers | undefined
  readonly cookies?: Record<string, string> | undefined
}

/**
 * @since 0.2.0
 */
export interface Rendered {
  readonly _tag: "Rendered"
  readonly node: ReactNode
}

/**
 * A redirect, `notFound`, `forbidden` or `unauthorized`, including the 404 for
 * params that fail their schema.
 *
 * @since 0.2.0
 */
export interface Navigated {
  readonly _tag: "Navigated"
  readonly navigation: Navigation
}

/**
 * @since 0.2.0
 */
export type PageOutcome = Rendered | Navigated

/**
 * What an `App.fn` export returned, or its navigation.
 *
 * @since 0.3.0
 */
export type FnOutcome<A> = { readonly _tag: "Returned"; readonly value: A } | Navigated

/**
 * The action's result, or its navigation, plus the cookie jar after it ran.
 *
 * @since 0.2.0
 */
export type ActionOutcome<A, E> =
  & ({ readonly _tag: "Result"; readonly result: ActionResult.ActionResult<A, E> } | Navigated)
  & {
    readonly cookies: Readonly<Record<string, string>>
    /** The cache calls the action made, in order, such as `updateTag`. */
    readonly cache: ReadonlyArray<CacheCall>
  }

/**
 * The route's response, plus the cookie jar after it ran.
 *
 * @since 0.2.0
 */
export interface RouteOutcome {
  readonly response: Response
  readonly cookies: Readonly<Record<string, string>>
  /** The cache calls the route made, in order, such as `revalidateTag`. */
  readonly cache: ReadonlyArray<CacheCall>
}

type Params = RawParams

const within = <T>(kind: TestRequest["kind"], init: RequestInit, f: () => Promise<T>) => {
  const { headers, jar } = fakeRequest(init)
  const request: TestRequest = {
    headers,
    jar,
    cache: [],
    after: [],
    kind,
    phase: "call",
  }
  // Like Next.js, `Seam.after` tasks run once the call finishes, even when it throws.
  const drain = async () => {
    request.phase = "after"
    for (let i = 0; i < request.after.length; i++) await request.after[i]!()
  }
  const run = testRequests.run(request, f).finally(drain)
  return { run, cookies: () => Object.fromEntries(request.jar), cache: request.cache }
}

/** Next.js passes a page and a layout percent-encoded params, so plain values are encoded first. */
const encodeParams = (params: Params = {}): Promise<Params> =>
  Promise.resolve(Object.fromEntries(
    Object.entries(params).map(([name, value]) => [
      name,
      typeof value === "string" ? encodeURIComponent(value) : value?.map(encodeURIComponent),
    ]),
  ))

const rendered = async (run: Promise<ReactNode>): Promise<PageOutcome> => {
  try {
    return { _tag: "Rendered", node: await run }
  } catch (error) {
    if (isTestNavigation(error)) return { _tag: "Navigated", navigation: error.navigation }
    throw error
  }
}

/**
 * Renders a page export.
 *
 * @since 0.2.0
 */
export const page = (
  Page: PageExport,
  init: RequestInit & { readonly params?: Params | undefined; readonly searchParams?: Params | undefined } = {},
): Promise<PageOutcome> =>
  rendered(
    within("render", init, () =>
      Page({ params: encodeParams(init.params), searchParams: Promise.resolve(init.searchParams ?? {}) })).run,
  )

/**
 * Renders a layout export. `slots` fills its parallel-route props.
 *
 * @since 0.2.0
 */
export const layout = (
  Layout: LayoutExport,
  init: RequestInit & {
    readonly params?: Params | undefined
    readonly children?: ReactNode
    readonly slots?: Readonly<Record<string, ReactNode>> | undefined
  } = {},
): Promise<PageOutcome> =>
  rendered(
    within("render", init, () =>
      Layout({ ...init.slots, params: encodeParams(init.params), children: init.children ?? null })).run,
  )

/**
 * Renders an `App.component` with its props.
 *
 * @since 0.2.0
 */
export const component = <P>(
  Component: (props: P) => Promise<ReactNode>,
  props: P,
  init: RequestInit = {},
): Promise<PageOutcome> => rendered(within("render", init, () => Component(props)).run)

/**
 * Calls an `App.fn` export, such as `generateMetadata`, with the arguments
 * Next.js would pass.
 *
 * @example
 * const outcome = await SeamTest.fn(generateMetadata, [{ params: Promise.resolve({ id: "1" }) }])
 * expect(outcome).toEqual({ _tag: "Returned", value: { title: "Job 1" } })
 *
 * @since 0.3.0
 */
export const fn = async <Args extends ReadonlyArray<unknown>, A>(
  f: (...args: Args) => Promise<A>,
  args: Args,
  init: RequestInit = {},
): Promise<FnOutcome<A>> => {
  try {
    return { _tag: "Returned", value: await within("render", init, () => f(...args)).run }
  } catch (error) {
    if (isTestNavigation(error)) return { _tag: "Navigated", navigation: error.navigation }
    throw error
  }
}

/**
 * Calls an action with data or a `FormData`, as the browser would.
 *
 * @since 0.2.0
 */
export const action = async <In, A, E>(
  act: Action<In, A, E>,
  input?: In | FormData,
  init: RequestInit = {},
): Promise<ActionOutcome<A, E>> => {
  const call = act as unknown as (input: unknown) => Promise<ActionResult.ActionResult<A, E>>
  const { run, cookies, cache } = within("act", init, () => call(input))
  try {
    const result = await run
    return { _tag: "Result", result, cookies: cookies(), cache }
  } catch (error) {
    if (isTestNavigation(error)) return { _tag: "Navigated", navigation: error.navigation, cookies: cookies(), cache }
    throw error
  }
}

/**
 * Calls a route export. Pass a `Request`, or a URL for a GET. `headers`
 * adds to the request's own.
 *
 * @since 0.2.0
 */
export const route = async (
  handler: ParamsRouteExport,
  request: Request | string,
  init: RequestInit & { readonly params?: Params | undefined } = {},
): Promise<RouteOutcome> => {
  const given = typeof request === "string" ? new Request(request) : request
  const merged = new Headers(given.headers)
  new Headers(init.headers).forEach((value, name) => merged.set(name, value))
  const { headers } = fakeRequest({ headers: merged, cookies: init.cookies })
  // The handler, the body parser and Seam.header all see the same headers.
  // Rebuilt only when init adds some, since rebuilding takes the caller's body.
  const req = init.headers === undefined && init.cookies === undefined ? given : new Request(given, { headers })
  const { run, cookies, cache } = within("act", { headers, cookies: init.cookies }, () =>
    handler(req, { params: Promise.resolve(init.params ?? {}) }))
  const response = await run
  return { response, cookies: cookies(), cache }
}

/**
 * Request services built from plain values, for a test that runs an Effect
 * without a seam export. The same as `Seam.testLayer`.
 *
 * @since 0.3.0
 */
export { testLayer } from "./Request.ts"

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
import type { Action } from "./App.ts"
import { type CacheCall, isTestNavigation, testRequests } from "./internal/testStore.ts"
import type { Navigation } from "./Nav.ts"

/**
 * The fake request.
 *
 * @since 0.2.0
 */
export interface RequestInit {
  readonly headers?: Record<string, string> | Headers
  readonly cookies?: Record<string, string>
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

type PageExport = (props: { readonly params: Promise<unknown>; readonly searchParams: Promise<unknown> }) => Promise<ReactNode>

type LayoutExport = (
  props: { readonly params: Promise<unknown>; readonly children: ReactNode; readonly [slot: string]: unknown },
) => Promise<ReactNode>

// biome-ignore lint/suspicious/noExplicitAny: matches App.route's context, as Next passes it
type RouteExport = (request: Request, context: { readonly params: Promise<any> }) => Promise<Response>

type Params = Readonly<Record<string, string | ReadonlyArray<string> | undefined>>

const within = <T>(headers: Headers, init: RequestInit, f: () => Promise<T>) => {
  const jar = new Map(Object.entries(init.cookies ?? {}))
  const cache: Array<CacheCall> = []
  const after: Array<() => Promise<void>> = []
  // Like Next.js, `Seam.after` tasks run once the call finishes, even when it throws.
  const drain = async () => {
    for (let i = 0; i < after.length; i++) await after[i]!()
  }
  const run = testRequests.run({ headers, jar, cache, after }, f).then(
    async (value) => {
      await drain()
      return value
    },
    async (error: unknown) => {
      await drain()
      throw error
    },
  )
  return { run, cookies: () => Object.fromEntries(jar), cache }
}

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
  init: RequestInit & { readonly params?: Params; readonly searchParams?: Params } = {},
): Promise<PageOutcome> =>
  rendered(
    within(new Headers(init.headers), init, () =>
      Page({ params: Promise.resolve(init.params ?? {}), searchParams: Promise.resolve(init.searchParams ?? {}) })).run,
  )

/**
 * Renders a layout export. `slots` fills its parallel-route props.
 *
 * @since 0.2.0
 */
export const layout = (
  Layout: LayoutExport,
  init: RequestInit & {
    readonly params?: Params
    readonly children?: ReactNode
    readonly slots?: Readonly<Record<string, ReactNode>>
  } = {},
): Promise<PageOutcome> =>
  rendered(
    within(new Headers(init.headers), init, () =>
      Layout({ ...init.slots, params: Promise.resolve(init.params ?? {}), children: init.children ?? null })).run,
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
): Promise<PageOutcome> => rendered(within(new Headers(init.headers), init, () => Component(props)).run)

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
  const { run, cookies, cache } = within(new Headers(init.headers), init, () => call(input))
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
  handler: RouteExport,
  request: Request | string,
  init: RequestInit & { readonly params?: Params } = {},
): Promise<RouteOutcome> => {
  const req = typeof request === "string" ? new Request(request) : request
  const headers = new Headers(req.headers)
  new Headers(init.headers).forEach((value, name) => headers.set(name, value))
  const { run, cookies, cache } = within(headers, init, () => handler(req, { params: Promise.resolve(init.params ?? {}) }))
  const response = await run
  return { response, cookies: cookies(), cache }
}

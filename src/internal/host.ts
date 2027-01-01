/**
 * The one module that calls Next.js. Inside `SeamTest`, the same calls read
 * and write the fake request instead, so the services above never check
 * which one they run in. See SPEC D15.
 */
// `#next/...` is mapped in package.json. Next's server bundles match the
// `react-server` condition and get the bare specifier, which Next aliases per
// layer. Node and vitest get the `.js` file, which plain ESM can resolve.
import type { AsyncLocalStorage } from "node:async_hooks"
import * as NextCache from "#next/cache"
import { cookies as nextCookies, headers as nextHeaders } from "#next/headers"
import * as NextNavigation from "#next/navigation"
import { after as nextAfter, connection as nextConnection } from "#next/server"
import type { Navigation } from "../Nav.ts"
import type { ReadonlyHeaders } from "../Request.ts"
import { type CacheCall, type TestRequest, testNavigation, testRequests } from "./testStore.ts"
import { help } from "./help.ts"

type Jar = Awaited<ReturnType<typeof nextCookies>>

/** The options Next's `cookies().set(name, value, options)` takes. */
export type SetCookieOptions = NonNullable<Extract<Parameters<Jar["set"]>, [string, string, unknown?]>[2]>

/** The options Next's `cookies().delete({ name, ...options })` takes, besides the name. */
export type DeleteCookieOptions = Omit<Extract<Parameters<Jar["delete"]>, [object]>[0], "name">

/** Every call seam makes to Next.js. */
export interface Host {
  readonly headers: () => Promise<ReadonlyHeaders>
  readonly cookies: () => Promise<ReadonlyArray<{ readonly name: string; readonly value: string }>>
  readonly setCookie: (name: string, value: string, options?: SetCookieOptions) => Promise<void>
  readonly deleteCookie: (name: string, options?: DeleteCookieOptions) => Promise<void>
  readonly connection: () => Promise<void>
  readonly after: (task: () => Promise<void>) => void
  readonly cache: (call: CacheCall) => void
  /** Next throws to navigate, so this never returns. */
  readonly navigate: (nav: Navigation) => never
}

const next: Host = {
  headers: () => nextHeaders(),
  cookies: async () => (await nextCookies()).getAll().map(({ name, value }) => ({ name, value })),
  setCookie: async (name, value, options) => {
    const jar = await nextCookies()
    if (options === undefined) jar.set(name, value)
    else jar.set(name, value, options)
  },
  deleteCookie: async (name, options) => {
    const jar = await nextCookies()
    if (options === undefined) jar.delete(name)
    else jar.delete({ name, ...options })
  },
  connection: () => nextConnection(),
  after: (task) => nextAfter(task),
  cache: (call) => {
    switch (call._tag) {
      case "revalidatePath":
        return call.type === undefined ? NextCache.revalidatePath(call.path) : NextCache.revalidatePath(call.path, call.type)
      case "revalidateTag":
        return NextCache.revalidateTag(call.tag, call.profile)
      case "updateTag":
        return NextCache.updateTag(call.tag)
      case "refresh":
        return NextCache.refresh()
    }
  },
  navigate: (nav) => {
    const type = nav.replace === undefined
      ? undefined
      : nav.replace
      ? NextNavigation.RedirectType.replace
      : NextNavigation.RedirectType.push
    switch (nav.kind) {
      case "redirect":
        return NextNavigation.redirect(nav.url ?? "/", type)
      case "permanentRedirect":
        return NextNavigation.permanentRedirect(nav.url ?? "/", type)
      case "notFound":
        return NextNavigation.notFound()
      case "forbidden":
        return NextNavigation.forbidden()
      case "unauthorized":
        return NextNavigation.unauthorized()
    }
  },
}

/**
 * The fake request: cookies live in a map, and after tasks, cache calls and
 * navigations are recorded. Inside `Seam.after` work it refuses what Next.js
 * refuses there: cookie writes and `refresh` anywhere, and reading the
 * request in a page.
 */
const test = (request: TestRequest): Host => {
  const read = <A>(what: string, value: () => A): Promise<A> => {
    if (request.phase === "after" && request.kind === "render") {
      return Promise.reject(new Error(help(`seam: Seam.after work in a page cannot read ${what}, as in Next.js. Read it before Seam.after and pass it in.`, "after-request")))
    }
    return Promise.resolve(value())
  }
  const write = (what: string, f: () => void): Promise<void> => {
    if (request.phase === "after") {
      return Promise.reject(new Error(help(`seam: Seam.after work cannot ${what}, since the response is already sent. Do it in the call itself.`, "after-response")))
    }
    f()
    return Promise.resolve()
  }
  return {
    headers: () => read("headers", () => request.headers),
    cookies: () => read("cookies", () => [...request.jar].map(([name, value]) => ({ name, value }))),
    setCookie: (name, value) => write("set a cookie", () => request.jar.set(name, value)),
    deleteCookie: (name) => write("delete a cookie", () => request.jar.delete(name)),
    connection: async () => {},
    after: (task) => void request.after.push(task),
    cache: (call) => {
      if (call._tag === "refresh" && request.phase === "after") {
        throw new Error(help("seam: Seam.after work cannot call refresh, since the response is already sent. Call it in the action itself.", "after-response"))
      }
      request.cache.push(call)
    },
    navigate: (nav) => {
      throw testNavigation(nav)
    },
  }
}

/** Next.js, or the fake request when the call runs inside `SeamTest`. Call it inside the call's snapshot. */
export const host = (): Host => {
  const request = testRequests.getStore()
  return request === undefined ? next : test(request)
}

/** What seam reads of a Next.js work unit. */
interface WorkUnit {
  readonly type?: unknown
  /** Set while a request renders in stages, the way `next dev` checks what a prerender would do. */
  readonly stagedRendering?: unknown
}

type NextStore<A> = Pick<AsyncLocalStorage<A>, "getStore" | "exit">

/**
 * A store Next.js keeps on `globalThis` under `Symbol.for("@next/<name>@<version>")`.
 * Next.js has no public way to read it. If a release moves it, this is `undefined`.
 */
const findStore = <A>(name: string): NextStore<A> | undefined => {
  const g = globalThis as Record<symbol, unknown>
  const key = Object.getOwnPropertySymbols(g).find((s) => s.description?.startsWith(`@next/${name}@`))
  return key === undefined ? undefined : g[key] as NextStore<A>
}

/** Next.js's work-unit store, once found. */
let workUnits: NextStore<WorkUnit> | undefined

/** What Next.js is rendering now. */
const workUnit = (): WorkUnit | undefined => (workUnits ??= findStore("work-unit-async-storage"))?.getStore()

let works: NextStore<{ readonly route?: unknown }> | undefined

/**
 * The pattern of the route Next.js is serving, such as `/jobs/[id]`, which it
 * does not pass to the handler. `undefined` when its store can't be read. Then
 * the path and the params give a best guess. See SPEC D37.
 */
export const servedRoute = (): string | undefined => {
  const route = (works ??= findStore("work-async-storage"))?.getStore()?.route
  return typeof route === "string" ? route : undefined
}

const isPrerender = (unit: WorkUnit | undefined): boolean =>
  typeof unit?.type === "string" && unit.type.startsWith("prerender")

/**
 * True while Next.js prerenders: during `next build`, or when `next start`
 * regenerates a static route. A read of request data there makes the route
 * dynamic, or fails the regeneration. If Next.js moves its store, this is
 * false outside `next build`, and callers read the request as before.
 */
export const prerendering = (): boolean =>
  process.env.NEXT_PHASE === "phase-production-build" || isPrerender(workUnit())

/**
 * True while Next.js takes a read of the clock or of random numbers for page
 * output. Under Cache Components it fails a prerender for one. See SPEC D29.
 */
export const watched = (): boolean => {
  const unit = workUnit()
  return isPrerender(unit) || (unit?.type === "request" && unit.stagedRendering !== undefined)
}

/**
 * Runs `f` where Next.js does not take its clock and random reads for page
 * output, by leaving the work-unit store while `f` runs. Next.js does the same
 * for its own spans. Only for reads that never reach the page.
 */
export const unwatched = <A>(f: () => A): A => watched() ? workUnits!.exit(f) : f()

/**
 * Waits for a request, when the render must not go on without one. Else
 * `undefined`, so a request pays nothing. Next.js refuses `io()` inside
 * `after()`, where there is no output to keep fresh.
 */
export const forRequest = (): Promise<void> | undefined => {
  if (!watched()) return undefined
  try {
    return NextCache.io()
  } catch {
    return undefined
  }
}

/** Rethrows a Next.js control-flow error, such as a redirect or a dynamic-usage bailout. Else does nothing. */
export const rethrowNext = (error: unknown): void => NextNavigation.unstable_rethrow(error)

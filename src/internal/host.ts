/**
 * The one module that calls Next.js. Inside `SeamTest`, the same calls read
 * and write the fake request instead, so the services above never check
 * which one they run in. See SPEC D15.
 */
// `#next/...` is mapped in package.json. Next's server bundles match the
// `react-server` condition and get the bare specifier, which Next aliases per
// layer. Node and vitest get the `.js` file, which plain ESM can resolve.
import * as NextCache from "#next/cache"
import { cookies as nextCookies, headers as nextHeaders } from "#next/headers"
import * as NextNavigation from "#next/navigation"
import { after as nextAfter, connection as nextConnection } from "#next/server"
import type { Navigation } from "../Nav.ts"
import { type CacheCall, type TestRequest, testNavigation, testRequests } from "./testStore.ts"

type Jar = Awaited<ReturnType<typeof nextCookies>>

/** The options Next's `cookies().set(name, value, options)` takes. */
export type SetCookieOptions = NonNullable<Extract<Parameters<Jar["set"]>, [string, string, unknown?]>[2]>

/** The options Next's `cookies().delete({ name, ...options })` takes, besides the name. */
export type DeleteCookieOptions = Omit<Extract<Parameters<Jar["delete"]>, [object]>[0], "name">

/** Every call seam makes to Next.js. */
export interface Host {
  readonly headers: () => Promise<Omit<Headers, "append" | "delete" | "set">>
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

/** The fake request: cookies live in a map, and after tasks, cache calls and navigations are recorded. */
const test = (request: TestRequest): Host => ({
  headers: async () => request.headers,
  cookies: async () => [...request.jar].map(([name, value]) => ({ name, value })),
  setCookie: async (name, value) => void request.jar.set(name, value),
  deleteCookie: async (name) => void request.jar.delete(name),
  connection: async () => {},
  after: (task) => void request.after.push(task),
  cache: (call) => void request.cache.push(call),
  navigate: (nav) => {
    throw testNavigation(nav)
  },
})

/** Next.js, or the fake request when the call runs inside `SeamTest`. Call it inside the call's snapshot. */
export const host = (): Host => {
  const request = testRequests.getStore()
  return request === undefined ? next : test(request)
}

/** Rethrows a Next.js control-flow error, such as a redirect or a dynamic-usage bailout. Else does nothing. */
export const rethrowNext = (error: unknown): void => NextNavigation.unstable_rethrow(error)

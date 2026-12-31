import { AsyncLocalStorage } from "node:async_hooks"

/** Stand-in for Next.js's request store, read by the mocked next/headers. */
export const requestStore = new AsyncLocalStorage<{
  readonly headers: Headers
  readonly cookies: Map<string, string>
}>()

export const inRequest = <A>(
  init: { readonly headers?: Record<string, string>; readonly cookies?: Record<string, string> },
  f: () => A,
): A =>
  requestStore.run({
    headers: new Headers(init.headers),
    cookies: new Map(Object.entries(init.cookies ?? {})),
  }, f)

/** Every argument the mocked cookie jar's delete received, newest last. */
export const cookieDeletes: Array<unknown> = []

/** Captures what Next.js would throw, so tests can assert on digests. */
export const thrown = async (f: () => Promise<unknown>): Promise<unknown> => {
  try {
    await f()
  } catch (error) {
    return error
  }
  throw new Error("expected a throw")
}

export const digestOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : "<no digest>"

/** Every call the mocked next/cache received, oldest first. */
export const cacheCalls: Array<ReadonlyArray<unknown>> = []

/** Every callback the mocked next/server after() received, oldest first. */
export const afterCallbacks: Array<() => unknown> = []

/** The x-request header of each request that called the mocked next/server connection(). */
export const connections: Array<string> = []

/** What the mocked next/cache io() answers. A test sets it to play a prerender, where the real one never resolves. */
export const nextIo: { answer: () => Promise<void> } = { answer: () => Promise.resolve() }

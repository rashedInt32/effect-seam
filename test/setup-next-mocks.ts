import { vi } from "vitest"
import { afterCallbacks, cacheCalls, connections, cookieDeletes, nextIo, requestStore } from "./helpers.ts"

process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS = "true"

// next/headers reads the request from AsyncLocalStorage, like the real one.
vi.mock("next/headers", () => {
  const store = () => {
    const s = requestStore.getStore()
    if (s === undefined) throw new Error("headers() called outside a request")
    return s
  }
  return {
    headers: async () => store().headers,
    cookies: async () => {
      const s = store()
      return {
        getAll: () => [...s.cookies].map(([name, value]) => ({ name, value })),
        get: (name: string) => (s.cookies.has(name) ? { name, value: s.cookies.get(name) } : undefined),
        set: (name: string, value: string) => {
          s.cookies.set(name, value)
        },
        delete: (arg: string | { readonly name: string }) => {
          cookieDeletes.push(arg)
          s.cookies.delete(typeof arg === "string" ? arg : arg.name)
        },
      }
    },
  }
})

// next/cache records each call, and like the real one needs a request.
vi.mock("next/cache", () => {
  const call = (name: string) => (...args: ReadonlyArray<unknown>) => {
    if (requestStore.getStore() === undefined) throw new Error(`${name}() called outside a request`)
    cacheCalls.push([name, ...args])
  }
  return {
    revalidatePath: call("revalidatePath"),
    revalidateTag: call("revalidateTag"),
    updateTag: call("updateTag"),
    refresh: call("refresh"),
    io: () => nextIo.answer(),
  }
})

// next/server's after() queues the callback, like the real one, until the test runs it.
vi.mock("next/server", () => ({
  after: (callback: () => unknown) => {
    if (requestStore.getStore() === undefined) throw new Error("after() called outside a request")
    afterCallbacks.push(callback)
  },
  // connection() resolves inside a request, like the real one at request time.
  connection: () => {
    const store = requestStore.getStore()
    if (store === undefined) return Promise.reject(new Error("connection() called outside a request"))
    connections.push(store.headers.get("x-request") ?? "")
    return Promise.resolve()
  },
}))

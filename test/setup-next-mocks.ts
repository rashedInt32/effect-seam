import { vi } from "vitest"
import { cookieDeletes, requestStore } from "./helpers.ts"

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

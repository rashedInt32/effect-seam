import { Effect } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { App } from "../lib/app"
import { query, stars } from "./query"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it("a page fails with the database's own error, and a route answers 500", async () => {
  const down = new TypeError("Can't reach database server")
  vi.stubGlobal("db", { users: () => Promise.reject(down) })
  vi.spyOn(console, "error").mockImplementation(() => {})
  const users = query((client) => client.users())
  await expect(App.page(Effect.as(users, null))({} as never)).rejects.toBe(down)
  const GET = App.route(Effect.map(users, (all) => Response.json(all)))
  expect((await GET()).status).toBe(500)
})

it("a failure with an answer is recovered", async () => {
  vi.stubGlobal("countStars", () => Promise.reject(new Error("offline")))
  expect(await Effect.runPromise(stars)).toBe(0)
})

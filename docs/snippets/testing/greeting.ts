// lib/greeting.ts
import { Seam } from "effect-seam"
import { Effect } from "effect"

// Reads a header and sets a cookie, like a real handler.
export const greeting = Effect.gen(function*() {
  const who = (yield* Seam.header("x-who")) ?? "there"
  yield* Seam.setCookie("greeted", who)
  return `hello ${who}`
})

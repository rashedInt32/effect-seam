// lib/greeting.ts
import { Seam } from "effect-seam"
import { Effect } from "effect"

export const greeting = Effect.gen(function*() {
  const who = (yield* Seam.header("x-who")) ?? "there"
  yield* Seam.setCookie("greeted", who)
  return `hello ${who}`
})

"use server"

import { Effect } from "effect"
import { App, Counter } from "@/lib/app"

export const bump = App.action(Effect.gen(function*() {
  return yield* (yield* Counter).next
}))

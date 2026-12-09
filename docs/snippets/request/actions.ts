// app/settings/actions.ts
"use server"

import { Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"

export const setTheme = App.action(
  { input: Schema.Struct({ theme: Schema.Literals(["light", "dark"]) }) },
  Effect.fn("setTheme")(function*({ theme }) {
    yield* Seam.setCookie("theme", theme, {
      path: "/",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 365,
    })
  }),
)

export const resetTheme = App.action(Effect.gen(function*() {
  yield* Seam.deleteCookie("theme", { path: "/" })
}))

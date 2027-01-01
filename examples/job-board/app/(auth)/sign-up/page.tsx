import { App } from "@/lib/app"
import { Demo } from "@/lib/demo"
import { Nav } from "effect-seam"
import { Effect } from "effect"
import type { Metadata } from "next"
import { SignUpForm } from "../SignUpForm"

export const metadata: Metadata = { title: "Sign up" }

export default App.page(Effect.gen(function*() {
  if (yield* Effect.orDie(Demo)) return yield* Nav.redirect("/sign-in")
  return (
    <div className="flex max-w-sm flex-col gap-6">
      <h1 className="text-xl font-medium">Sign up</h1>
      <SignUpForm />
    </div>
  )
}))

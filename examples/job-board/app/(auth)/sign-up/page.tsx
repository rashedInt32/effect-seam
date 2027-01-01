import { App } from "@/lib/app"
import { Demo } from "@/lib/demo"
import { Effect, Schema } from "effect"
import type { Metadata } from "next"
import { LocalPath } from "../schema"
import { SignIn } from "../SignIn"
import { SignUpForm } from "../SignUpForm"

export const metadata: Metadata = { title: "Sign up" }

export default App.page(
  { searchParams: Schema.Struct({ to: Schema.optional(LocalPath) }) },
  Effect.fn("SignUpPage")(function*({ searchParams }) {
    const to = searchParams.to ?? "/"
    if (yield* Effect.orDie(Demo)) return <SignIn title="Sign in" to={to} />
    return (
      <div className="flex max-w-sm flex-col gap-6">
        <h1 className="text-xl font-medium">Sign up</h1>
        <SignUpForm to={to} />
      </div>
    )
  }),
)

import { App } from "@/lib/app"
import { Demo } from "@/lib/demo"
import { Effect } from "effect"
import type { Metadata } from "next"
import Link from "next/link"
import { GuestForm } from "../GuestForm"
import { SignInForm } from "../SignInForm"

export const metadata: Metadata = { title: "Sign in" }

export default App.page(Effect.gen(function*() {
  const demo = yield* Effect.orDie(Demo)
  return (
    <div className="flex max-w-sm flex-col gap-6">
      <h1 className="text-xl font-medium">Sign in</h1>
      {demo ? <GuestForm /> : (
        <>
          <SignInForm />
          <p className="text-sm text-muted-foreground">
            New here? <Link href="/sign-up" className="underline">Sign up</Link>
          </p>
        </>
      )}
    </div>
  )
}))

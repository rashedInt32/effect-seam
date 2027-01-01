import { App } from "@/lib/app"
import { Effect } from "effect"
import type { Metadata } from "next"
import { SignIn } from "../SignIn"

export const metadata: Metadata = { title: "Sign in" }

export default App.page(Effect.sync(() => <SignIn title="Sign in" to="/" />))

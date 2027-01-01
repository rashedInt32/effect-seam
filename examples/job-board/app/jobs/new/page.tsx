import { App, viewer } from "@/lib/app"
import { Effect } from "effect"
import type { Metadata } from "next"
import { SignIn } from "../../(auth)/SignIn"
import { JobForm } from "../JobForm"

export const metadata: Metadata = { title: "Post a job" }

export default App.page(Effect.gen(function*() {
  const user = yield* Effect.orDie(viewer())
  if (user === undefined) {
    return <SignIn title="Sign in to post a job" to="/jobs/new" />
  }
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-medium">Post a job</h1>
      <JobForm />
    </div>
  )
}))

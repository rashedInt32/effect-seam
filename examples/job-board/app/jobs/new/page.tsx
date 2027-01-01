import { SignedIn } from "@/lib/app"
import { Effect } from "effect"
import type { Metadata } from "next"
import { JobForm } from "../JobForm"

export const metadata: Metadata = { title: "Post a job" }

// Without a session, SignedIn sends the visitor to the sign-in page.
export default SignedIn.page(Effect.sync(() => (
  <div className="flex flex-col gap-6">
    <h1 className="text-xl font-medium">Post a job</h1>
    <JobForm />
  </div>
)))

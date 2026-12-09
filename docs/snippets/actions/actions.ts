// app/jobs/actions.ts
"use server"

import { Nav, Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { SignedIn } from "@/lib/guards"
import { Jobs } from "@/lib/jobs"
import { NewJob, QueueFull } from "@/lib/jobs/schema"

// The browser gets QueueFull as a typed value. Other failures stay hidden.
export const submitJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("submitJob")(function*(input) {
    // input is already decoded and typed as NewJob.
    const jobs = yield* Jobs
    const job = yield* jobs.submit(input)
    return { id: job.id }
  }),
)

// SignedIn sends signed-out visitors to the login page before this runs.
export const archiveJob = SignedIn.action(
  { input: Schema.Struct({ id: Schema.String }) },
  Effect.fn("archiveJob")(function*({ id }) {
    // An unknown id ends the action with Next's notFound().
    const jobs = yield* Jobs
    yield* jobs.archive(id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    yield* Seam.setCookie("last-archived", id, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    })
    // Refresh the job list, then send the browser to it.
    yield* Seam.revalidatePath("/jobs")
    return yield* Nav.redirect("/jobs")
  }),
)

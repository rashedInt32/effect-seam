// app/jobs/actions.ts
"use server"

import { Nav, Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { revalidatePath } from "next/cache"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob, QueueFull } from "@/lib/jobs/schema"
import { Sessions } from "@/lib/sessions"

export const submitJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("submitJob")(function*(input) {
    const jobs = yield* Jobs
    const job = yield* jobs.submit(input)
    return { id: job.id }
  }),
)

export const archiveJob = App.action(
  { input: Schema.Struct({ id: Schema.String }) },
  Effect.fn("archiveJob")(function*({ id }) {
    const sessions = yield* Sessions
    yield* sessions.current.pipe(
      Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
    )
    const jobs = yield* Jobs
    yield* jobs.archive(id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    yield* Seam.setCookie("last-archived", id, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    })
    yield* Effect.sync(() => revalidatePath("/jobs"))
    return yield* Nav.redirect("/jobs")
  }),
)

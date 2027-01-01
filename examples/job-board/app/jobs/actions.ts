"use server"

import { CurrentUser, SignedIn } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { JobId, JobInput } from "@/lib/jobs/schema"
import { Nav } from "effect-seam"
import { Effect, Schema } from "effect"

// SignedIn runs first, so a signed-out caller never gets here.
export const saveJob = SignedIn.action(
  { input: JobInput },
  Effect.fn("saveJob")(function*(input) {
    const jobs = yield* Jobs
    const user = yield* CurrentUser
    const id = yield* jobs.save(input, user.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return yield* Nav.redirect(`/jobs/${id}`)
  }),
)

export const removeJob = SignedIn.action(
  { input: Schema.Struct({ id: JobId }) },
  Effect.fn("removeJob")(function*({ id }) {
    const jobs = yield* Jobs
    const user = yield* CurrentUser
    yield* jobs.remove(id, user.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return yield* Nav.redirect("/")
  }),
)

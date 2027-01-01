"use server"

import { App, CurrentUser, formUser, SignedIn } from "@/lib/app"
import { Auth } from "@/lib/auth"
import { orKeepForm } from "@/lib/database"
import { Jobs } from "@/lib/jobs"
import { JobId, JobInput } from "@/lib/jobs/schema"
import { Nav, Seam } from "effect-seam"
import { Effect, Schema } from "effect"

// A long form, so a session that ended must not cost anyone their text.
export const saveJob = App.action(
  { input: JobInput },
  Effect.fn("saveJob")(function*(input) {
    const user = yield* formUser
    const jobs = yield* Jobs
    const auth = yield* Auth
    yield* Seam.after(auth.tidy)
    const id = yield* jobs.save(input, user.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return yield* Nav.redirect(`/jobs/${id}`)
  }, orKeepForm),
)

// SignedIn runs first, so a signed-out caller never gets here.
export const removeJob = SignedIn.action(
  { input: Schema.Struct({ id: JobId }) },
  Effect.fn("removeJob")(function*({ id }) {
    const jobs = yield* Jobs
    const user = yield* CurrentUser
    yield* jobs.remove(id, user.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    // Or Back would still show the job, from what the browser kept.
    yield* Seam.revalidatePath("/", "layout")
    return yield* Nav.redirect("/")
  }),
)

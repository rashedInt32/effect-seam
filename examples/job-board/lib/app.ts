// lib/app.ts: the app, and who is looking at it.
import { Nav, Seam } from "effect-seam"
import { Context, Effect, Layer } from "effect"
import { Auth, AuthLive, type User } from "@/lib/auth"
import { DatabaseLive } from "@/lib/database"
import { Jobs, JobsLive } from "@/lib/jobs"

const Live = Layer.mergeAll(AuthLive, JobsLive).pipe(
  Layer.provide(DatabaseLive),
)

// Every failed route answers { "error": "..." }.
const errorResponse: Seam.ErrorResponse = ({ issues, reason, status }) =>
  Response.json(
    status >= 500
      ? { error: "Something went wrong" }
      : { error: reason, ...(issues.length > 0 ? { issues } : {}) },
    { status },
  )

export const App = Seam.make(Live, { errorResponse })

// Shared by the header, a page and its metadata in one render.
export const viewer = Seam.cached(Effect.fn("viewer")(function*() {
  const auth = yield* Auth
  return yield* auth.viewer
}))

export const findJob = Seam.cached(Effect.fn("findJob")(function*(id: string) {
  const jobs = yield* Jobs
  const user = yield* viewer()
  return yield* jobs.find(id, user?.id).pipe(
    Effect.catchTag("JobNotFound", () => Nav.notFound),
  )
}))

/** The signed-in user, for every page and action behind SignedIn. */
export class CurrentUser
  extends Context.Service<CurrentUser, User>()("app/CurrentUser")
{}

export const SignedIn = App.with(
  CurrentUser,
  Effect.gen(function*() {
    const user = yield* viewer()
    return user === undefined ? yield* Nav.redirect("/sign-in") : user
  }),
)

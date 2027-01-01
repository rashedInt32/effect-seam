// lib/app.ts: the app, and who is looking at it.
import { Form, Nav, Seam } from "effect-seam"
import { Context, Effect, Layer } from "effect"
import { Auth, AuthLive, type User } from "@/lib/auth"
import { DatabaseLive } from "@/lib/database"
import { CANT_SAVE, Jobs, JobsLive, SIGNED_OUT } from "@/lib/jobs"
import { LimitsLive } from "@/lib/limits"

const Live = Layer.mergeAll(
  AuthLive.pipe(Layer.provide(LimitsLive)),
  JobsLive,
).pipe(Layer.provide(DatabaseLive))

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
  const user = yield* Effect.orDie(viewer())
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
    const user = yield* Effect.orDie(viewer())
    return user === undefined ? yield* Nav.redirect("/sign-in") : user
  }),
)

/**
 * The user who sends a long form. SignedIn would send a signed-out one away,
 * and what they typed with them. This leaves a message on the form instead.
 */
export const formUser = Effect.gen(function*() {
  const user = yield* viewer().pipe(
    Effect.catchTag("SignInDown", (error) =>
      Effect.andThen(Effect.logError(error), Form.invalid({ "": CANT_SAVE }))),
  )
  if (user === undefined) return yield* Form.invalid({ "": SIGNED_OUT })
  return user
})

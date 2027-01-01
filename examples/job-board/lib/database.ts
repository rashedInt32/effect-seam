import { PgClient } from "@effect/sql-pg"
import { Form } from "effect-seam"
import { Config, Effect, Predicate, Schema } from "effect"

export const DatabaseUrl = Config.Redacted("DATABASE_URL")

// Neon's pooled address. A few connections are plenty for one server.
export const DatabaseLive = PgClient.layerConfig({
  url: DatabaseUrl,
  maxConnections: Config.succeed(5),
  connectTimeout: Config.succeed("10 seconds"),
  acquireTimeout: Config.succeed("10 seconds"),
})

export class DatabaseDown
  extends Schema.TaggedError<DatabaseDown>()("DatabaseDown", {
    cause: Schema.Defect(),
  })
{}

/** A query gets 10 seconds, or a stuck one would hold its connection for good. */
export const orDown = <A, E, R>(query: Effect.Effect<A, E, R>) =>
  Effect.timeout(query, "10 seconds").pipe(
    Effect.mapError((cause) => new DatabaseDown({ cause })),
  )

/** For a page: when its query fails, the visitor sees the error page. */
export const orErrorPage = <A, E, R>(query: Effect.Effect<A, E, R>) =>
  Effect.orDie(orDown(query))

/**
 * For a form: the error page would take away what was typed. So the form stays
 * and says this. It is our fault all the same, and goes to the log.
 */
export const orKeepForm = <A, E, R>(action: Effect.Effect<A, E, R>) =>
  Effect.catchIf(
    action,
    (error): error is Extract<E, DatabaseDown> =>
      Predicate.isTagged(error, "DatabaseDown"),
    (error) =>
      Effect.andThen(Effect.logError(error), Form.invalid({ "": OUR_FAULT })),
  )

const OUR_FAULT =
  "Something is wrong on our side. Your text is still here. Try again in a moment."

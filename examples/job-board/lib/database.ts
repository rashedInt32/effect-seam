import { PgClient } from "@effect/sql-pg"
import { Config, Effect } from "effect"

export const DatabaseUrl = Config.Redacted("DATABASE_URL")

// Neon's pooled address. A few connections are plenty for one server.
export const DatabaseLive = PgClient.layerConfig({
  url: DatabaseUrl,
  maxConnections: Config.succeed(5),
  connectTimeout: Config.succeed("10 seconds"),
  acquireTimeout: Config.succeed("10 seconds"),
})

/** A query gets 10 seconds, or a stuck one would hold its connection for good. */
export const inTime = Effect.timeout("10 seconds")

/** When a query fails, that is nobody's input: the visitor sees the error page. */
export const orErrorPage = <A, E, R>(query: Effect.Effect<A, E, R>) =>
  Effect.orDie(inTime(query))

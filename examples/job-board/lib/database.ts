import { PgClient } from "@effect/sql-pg"
import { Config } from "effect"

export const DatabaseUrl = Config.Redacted("DATABASE_URL")

// Neon's pooled address. A few connections are plenty for one server.
export const DatabaseLive = PgClient.layerConfig({
  url: DatabaseUrl,
  maxConnections: Config.succeed(5),
})

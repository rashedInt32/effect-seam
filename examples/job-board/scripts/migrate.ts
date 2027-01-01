// npm run migrate: brings the database's tables up to date.
import { PgClient } from "@effect/sql-pg"
import { Config, Effect } from "effect"
import { Migrator } from "effect/sql"
import { migrations } from "../migrations/index.ts"
import { loadSettings } from "./settings.ts"

loadSettings()

// Neon wants table changes on its direct address, not the pooled one.
const Direct = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL_UNPOOLED").pipe(
    Config.orElse(() => Config.Redacted("DATABASE_URL")),
  ),
  maxConnections: Config.succeed(1),
})

const migrate = Migrator.make({})({ loader: migrations }).pipe(
  Effect.tap((done) =>
    Effect.sync(() =>
      console.log(
        done.length === 0
          ? "The tables are up to date."
          : `Ran ${done.map(([, name]) => name).join(", ")}.`,
      )
    )
  ),
  Effect.provide(Direct),
)

await Effect.runPromise(migrate).catch((error: unknown) => {
  console.error(error)
  console.error(
    "\nThe tables could not be made. A Neon database without an account is gone after 72 hours." +
      "\nThen remove its lines from .env.local and run: npm run setup",
  )
  process.exit(1)
})

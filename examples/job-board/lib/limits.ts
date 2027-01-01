// lib/limits.ts: how often one visitor may try something, such as a password.
import { Seam } from "effect-seam"
import { Config, Context, Effect, Layer, Redacted, Schema } from "effect"
import { SqlClient, SqlSchema } from "effect/sql"
import { createHmac } from "node:crypto"
import { orErrorPage } from "@/lib/database"

interface Limit {
  /** How many tries fit in the time. */
  readonly tries: number
  readonly minutes: number
}

export class Limits extends Context.Service<Limits, {
  /** Counts a try, and says whether it is within the limit. */
  readonly allow: (what: string, limit: Limit) => Effect.Effect<boolean>
  /** Starts the count over, as after a right password. */
  readonly forget: (what: string) => Effect.Effect<void>
  /** Where the request comes from, scrambled. The address is never kept. */
  readonly visitor: Effect.Effect<string, never, Seam.RequestContext>
  readonly forgetOld: Effect.Effect<void>
}>()("app/Limits") {}

export const LimitsLive = Layer.effect(
  Limits,
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const secret = Redacted.value(yield* Config.Redacted("BETTER_AUTH_SECRET"))
    // What is counted can hold an email, so only a scrambled form is stored.
    const scramble = (text: string) =>
      createHmac("sha256", secret).update(text).digest("base64url")

    const write = SqlSchema.findOne({
      Request: Schema.String,
      Result: Schema.Struct({ id: Schema.Int }),
      execute: (what) =>
        sql`insert into tries ${sql.insert({ what })} returning id`,
    })
    const count = SqlSchema.findOne({
      Request: Schema.Struct({ what: Schema.String, minutes: Schema.Int }),
      Result: Schema.Struct({ count: Schema.Int }),
      execute: ({ minutes, what }) =>
        sql`select count(*)::int as count from tries where what = ${what}
          and at > now() - ${minutes} * interval '1 minute'`,
    })

    return Limits.of({
      // The try is written down first, so many at once can't slip past the
      // count. A refused one is taken back, so it makes nobody wait longer.
      allow: Effect.fn("Limits.allow")(function*(what, { minutes, tries }) {
        const scrambled = scramble(what)
        const { id } = yield* write(scrambled)
        const counted = yield* count({ what: scrambled, minutes })
        if (counted.count <= tries) return true
        yield* sql`delete from tries where id = ${id}`
        return false
      }, orErrorPage),
      forget: (what) =>
        Effect.asVoid(orErrorPage(
          sql`delete from tries where what = ${scramble(what)}`,
        )),
      visitor: Effect.map(Seam.headers, (headers) =>
        scramble(headers.get("x-real-ip") ?? headers.get("x-forwarded-for") ?? "")),
      forgetOld: Effect.asVoid(orErrorPage(
        sql`delete from tries where at < now() - interval '1 day'`,
      )),
    })
  }),
)

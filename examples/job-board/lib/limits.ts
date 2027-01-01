// lib/limits.ts: how often one visitor may try something, such as a password.
import { Seam } from "effect-seam"
import { Config, Context, Effect, Layer, Redacted, Schema } from "effect"
import { SqlClient, SqlSchema } from "effect/sql"
import { createHmac } from "node:crypto"
import { type DatabaseDown, orDown } from "@/lib/database"

interface Limit {
  /** How many tries fit in the time. */
  readonly tries: number
  readonly minutes: number
}

export class Limits extends Context.Service<Limits, {
  /** Counts a try, and says whether it is within the limit. */
  readonly allow: (
    what: string,
    limit: Limit,
  ) => Effect.Effect<boolean, DatabaseDown>
  /** Starts the count over, as after a right password. */
  readonly forget: (what: string) => Effect.Effect<void, DatabaseDown>
  /** Where the request comes from, scrambled. The address is never kept. */
  readonly visitor: Effect.Effect<string, never, Seam.RequestContext>
  readonly forgetOld: Effect.Effect<void, DatabaseDown>
}>()("app/Limits") {}

/** One home or one server owns a whole network of IPv6 addresses, so all of them count as one. */
const networkOf = (address: string) => {
  if (!address.includes(":")) return address
  // An IPv4 address in IPv6 clothes, such as ::ffff:203.0.113.7.
  if (address.includes(".")) return address.slice(address.lastIndexOf(":") + 1)
  const [start = ""] = address.split("::")
  return [...start.split(":"), "0", "0", "0"].slice(0, 3).join(":")
}

export const LimitsLive = Layer.effect(
  Limits,
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const secret = Redacted.value(yield* Config.Redacted("BETTER_AUTH_SECRET"))
    // What is counted can hold an email, so only a scrambled form is stored.
    const scramble = (text: string) =>
      createHmac("sha256", secret).update(text).digest("base64url")

    // One row for each thing that is counted. The database adds to it in one
    // step, so many tries at once are all counted.
    const add = SqlSchema.findOne({
      Request: Schema.Struct({ what: Schema.String, minutes: Schema.Int }),
      Result: Schema.Struct({ count: Schema.Int }),
      execute: ({ minutes, what }) => {
        const over = sql`tries.since < now() - ${minutes} * interval '1 minute'`
        return sql`insert into tries ${sql.insert({ what, count: 1 })}
          on conflict (what) do update set
            count = case when ${over} then 1 else tries.count + 1 end,
            since = case when ${over} then now() else tries.since end
          returning count`
      },
    })

    return Limits.of({
      allow: (what, { minutes, tries }) =>
        orDown(add({ what: scramble(what), minutes })).pipe(
          Effect.map(({ count }) => count <= tries),
        ),
      forget: (what) =>
        Effect.asVoid(orDown(
          sql`delete from tries where what = ${scramble(what)}`,
        )),
      visitor: Effect.map(Seam.headers, (headers) => {
        const address = headers.get("x-real-ip") ??
          headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? ""
        return scramble(networkOf(address))
      }),
      // No limit here looks back further than an hour.
      forgetOld: Effect.asVoid(orDown(
        sql`delete from tries where since < now() - interval '1 hour'`,
      )),
    })
  }),
)

// lib/auth.ts: sign-in with Better Auth. All of it goes through this service
// and the actions, so the app opens no sign-in route of its own.
import { betterAuth } from "better-auth"
import { isAPIError } from "better-auth/api"
import { nextCookies } from "better-auth/next-js"
import { anonymous } from "better-auth/plugins"
import { Form, Seam } from "effect-seam"
import { Config, Context, Effect, Layer, Redacted, Schema } from "effect"
import { SqlClient, SqlSchema } from "effect/sql"
import { Pool } from "pg"
import { DatabaseDown, DatabaseUrl, orDown } from "@/lib/database"
import { Demo, GUESTS } from "@/lib/demo"
import { Limits } from "@/lib/limits"

export interface User {
  readonly id: string
  readonly name: string
}

export class TooManyGuests
  extends Schema.TaggedError<TooManyGuests>()("TooManyGuests", {})
{}

interface Credentials {
  readonly email: string
  /** As typed. The action opens the redacted one. See app/(auth)/actions.ts. */
  readonly password: string
}

// Each of these reads the request, so the caller provides it.
type FromRequest<A, E = never> = Effect.Effect<A, E, Seam.RequestContext>

export class Auth extends Context.Service<Auth, {
  /** The signed-in user, or nobody. */
  readonly viewer: FromRequest<User | undefined, DatabaseDown>
  readonly signUp: (
    person: Credentials & { readonly name: string },
  ) => FromRequest<void, DatabaseDown | Form.Invalid<"" | "email">>
  readonly signIn: (
    credentials: Credentials,
  ) => FromRequest<void, DatabaseDown | Form.Invalid<"">>
  /** Only in the demo. An account with no email, gone after a day. */
  readonly signInAsGuest: FromRequest<void, DatabaseDown | TooManyGuests>
  readonly signOut: FromRequest<void>
  /** Deletes what is too old to keep. Cheap, so it runs after some requests. */
  readonly tidy: Effect.Effect<void, DatabaseDown>
}>()("app/Auth") {}

const DAY = 24 * 60 * 60
const NO_EMAIL = "No emails in this demo. Try it as a guest."

interface Settings {
  readonly database: Pool
  readonly secret: string
  readonly baseURL: string
  readonly demo: boolean
}

const makeBetterAuth = (
  { baseURL, database, demo, secret }: Settings,
  writes: ReadonlyArray<ReturnType<typeof nextCookies>>,
) =>
  betterAuth({
    database,
    secret,
    baseURL,
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    session: {
      // Counted from the sign-in. A page can't write a cookie, so looking
      // around doesn't make it longer.
      expiresIn: demo ? DAY : 7 * DAY,
      disableSessionRefresh: true,
      // For 5 minutes after a sign-in the cookie itself says who you are, which
      // saves a query on each page. A session that is revoked lives as long.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
    },
    advanced: {
      useSecureCookies: process.env.NODE_ENV === "production",
      // Nobody here needs to know where people are or what they browse with.
      ipAddress: { disableIpTracking: true },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => ({ data: { ...session, userAgent: "" } }),
        },
      },
    },
    plugins: [anonymous({ generateName: () => "Guest" }), ...writes],
  })

/** What Better Auth refuses, such as a wrong password. */
class Refused extends Schema.TaggedError<Refused>()("Refused", {
  code: Schema.String,
}) {}

/** Runs one of its calls with the request's headers, where the cookies are. */
const call = <A>(run: (headers: Headers) => Promise<A>) =>
  Effect.flatMap(Seam.headers, (headers) =>
    Effect.tryPromise({ try: () => run(headers), catch: (error) => error }))
    .pipe(Effect.catch((error) =>
      isAPIError(error)
        ? Effect.fail(new Refused({ code: error.body?.code ?? "UNKNOWN" }))
        // Anything else is a fault, or Next.js's own business.
        : Effect.die(error)
    ))

/**
 * The request without its cookies, for a sign-in. Better Auth also looks at the
 * old cookie then, and when its session is gone it clears the new one with it.
 */
const startOver = (headers: Headers) => {
  const fresh = new Headers(headers)
  fresh.delete("cookie")
  return fresh
}

export const AuthLive = Layer.effect(
  Auth,
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const limits = yield* Limits
    const demo = yield* Demo
    const secret = yield* Config.Redacted("BETTER_AUTH_SECRET")
    const baseURL = yield* Config.String("BETTER_AUTH_URL").pipe(
      Config.withDefault("http://localhost:3000"),
    )
    // pg wants the strict check by its full name. Neon's address says require.
    const url = Redacted.value(yield* DatabaseUrl)
      .replace("sslmode=require", "sslmode=verify-full")
    const pool = yield* Effect.acquireRelease(
      Effect.sync(() =>
        new Pool({
          connectionString: url,
          max: 3,
          connectionTimeoutMillis: 10_000,
          query_timeout: 10_000,
        })
      ),
      (pool) => Effect.promise(() => pool.end()),
    )
    // Without a listener, a connection the database closes stops the server.
    pool.on("error", () => {})
    const settings = {
      database: pool,
      secret: Redacted.value(secret),
      baseURL,
      demo,
    }
    // Signing in and out writes the cookie, from inside an action. Looking up
    // who somebody is must not: it would clear an old cookie, and Next.js then
    // renders the page again, with the form that is open on it. So there are two.
    const auth = makeBetterAuth(settings, [nextCookies()])
    const reader = makeBetterAuth(settings, [])

    const countGuests = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ count: Schema.Int }),
      execute: () =>
        sql`select count(*)::int as count from "user" where "isAnonymous"`,
    })
    // Their jobs go with them.
    const forgetOldGuests = orDown(
      sql`delete from "user"
        where "isAnonymous" and "createdAt" < now() - interval '1 day'`,
    )
    const makeRoom = orDown(
      sql`delete from "user" where id in (
        select id from "user"
        where "isAnonymous" and "createdAt" < now() - interval '1 hour'
        order by "createdAt" limit 50
      )`,
    )
    const isFull = Effect.map(
      orDown(countGuests(undefined)),
      ({ count }) => count >= GUESTS,
    )
    const isTaken = Effect.fn("Auth.isTaken")(function*(email: string) {
      const found = yield* orDown(
        sql`select id from "user" where email = ${email.toLowerCase()}`,
      )
      return found.length > 0
    })
    const tidy = Effect.andThen(
      limits.forgetOld,
      demo ? Effect.asVoid(forgetOldGuests) : Effect.void,
    )

    const viewer = call((headers) => reader.api.getSession({ headers })).pipe(
      Effect.map((session) =>
        session === null
          ? undefined
          : { id: session.user.id, name: session.user.name }
      ),
      Effect.catchTag("Refused", (cause) =>
        Effect.fail(new DatabaseDown({ cause }))),
    )

    return Auth.of({
      tidy,
      viewer,

      signUp: Effect.fn("Auth.signUp")(function*({ email, name, password }) {
        if (demo) return yield* Form.invalid({ "": NO_EMAIL })
        const visitor = yield* limits.visitor
        if (!(yield* limits.allow(`sign-up ${visitor}`, { tries: 50, minutes: 60 }))) {
          return yield* Form.invalid({ "": "Too many tries. Come back in an hour." })
        }
        const body = { email, name, password }
        yield* call((headers) =>
          auth.api.signUpEmail({ body, headers: startOver(headers) })
        ).pipe(
          Effect.catchTag("Refused", Effect.fnUntraced(function*(refused) {
            // It is stricter about an address than our schema.
            if (["INVALID_EMAIL", "VALIDATION_ERROR"].includes(refused.code)) {
              return yield* Form.invalid({ email: "Must be an email address" })
            }
            // Of two sign-ups at once, the second fails without saying why.
            if (yield* isTaken(email)) {
              return yield* Form.invalid({ email: "Already taken" })
            }
            return yield* new DatabaseDown({ cause: refused })
          })),
        )
      }),

      // Better Auth limits only its own HTTP route, which this app doesn't
      // open. Ten tries are for one visitor and one account, so a stranger
      // can't easily lock you out. The others are against someone who tries
      // many accounts, and against many who try one.
      signIn: Effect.fn("Auth.signIn")(function*({ email, password }) {
        if (demo) return yield* Form.invalid({ "": NO_EMAIL })
        yield* Seam.after(tidy)
        const visitor = yield* limits.visitor
        const account = `sign-in to ${email.toLowerCase()}`
        const mine = `${account} by ${visitor}`
        const allowed =
          (yield* limits.allow(mine, { tries: 10, minutes: 15 })) &&
          (yield* limits.allow(`sign-in by ${visitor}`, { tries: 100, minutes: 15 })) &&
          (yield* limits.allow(account, { tries: 200, minutes: 15 }))
        if (!allowed) {
          return yield* Form.invalid({ "": "Too many tries. Wait 15 minutes." })
        }
        const body = { email, password }
        yield* call((headers) =>
          auth.api.signInEmail({ body, headers: startOver(headers) })
        ).pipe(
          // Never say which of the two is wrong.
          Effect.catchTag("Refused", () =>
            Form.invalid({ "": "Wrong email or password" })),
        )
        yield* limits.forget(mine)
      }),

      signInAsGuest: Effect.gen(function*() {
        if (!demo) return yield* Effect.die(new Error("Guests are for the demo"))
        // A guest already, as in a second tab.
        if ((yield* viewer) !== undefined) return
        yield* tidy
        const visitor = yield* limits.visitor
        if (!(yield* limits.allow(`guest ${visitor}`, { tries: 20, minutes: 60 }))) {
          return yield* new TooManyGuests()
        }
        if (yield* isFull) {
          yield* makeRoom
          if (yield* isFull) return yield* new TooManyGuests()
        }
        yield* call((headers) =>
          auth.api.signInAnonymous({ headers: startOver(headers) })
        ).pipe(
          Effect.catchTag("Refused", (cause) =>
            Effect.fail(new DatabaseDown({ cause }))),
        )
      }),

      signOut: call((headers) => auth.api.signOut({ headers })).pipe(
        Effect.orDie,
        Effect.asVoid,
      ),
    })
  }),
)

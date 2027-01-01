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
import { DatabaseUrl } from "@/lib/database"
import { Demo, GUESTS_AN_HOUR } from "@/lib/demo"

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
  readonly viewer: FromRequest<User | undefined>
  readonly signUp: (
    person: Credentials & { readonly name: string },
  ) => FromRequest<void, Form.Invalid<"" | "email">>
  readonly signIn: (
    credentials: Credentials,
  ) => FromRequest<void, Form.Invalid<"">>
  /** Only in the demo. An account with no email, gone after a day. */
  readonly signInAsGuest: FromRequest<void, TooManyGuests>
  readonly signOut: FromRequest<void>
}>()("app/Auth") {}

const makeBetterAuth = (database: Pool, secret: string, baseURL: string) =>
  betterAuth({
    database,
    secret,
    baseURL,
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    // The session is also kept in a signed cookie for 5 minutes, which saves a
    // query on each page. A session that is revoked can live that much longer.
    session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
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
    // nextCookies comes last. It writes the cookie from inside an action.
    plugins: [anonymous({ generateName: () => "Guest" }), nextCookies()],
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

const TRIES = 10

export const AuthLive = Layer.effect(
  Auth,
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const demo = yield* Demo
    const secret = yield* Config.Redacted("BETTER_AUTH_SECRET")
    const baseURL = yield* Config.String("BETTER_AUTH_URL").pipe(
      Config.withDefault("http://localhost:3000"),
    )
    // pg wants the strict check by its full name. Neon's address says require.
    const url = Redacted.value(yield* DatabaseUrl)
      .replace("sslmode=require", "sslmode=verify-full")
    const pool = yield* Effect.acquireRelease(
      Effect.sync(() => new Pool({ connectionString: url, max: 3 })),
      (pool) => Effect.promise(() => pool.end()),
    )
    // Without a listener, a connection the database closes stops the server.
    pool.on("error", () => {})
    const auth = makeBetterAuth(pool, Redacted.value(secret), baseURL)

    const Count = Schema.Struct({ count: Schema.Int })
    const triesOf = SqlSchema.findOne({
      Request: Schema.String,
      Result: Count,
      execute: (email) =>
        sql`select count(*)::int as count from sign_in_tries
          where email = ${email} and at > now() - interval '15 minutes'`,
    })
    const newGuests = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Count,
      execute: () =>
        sql`select count(*)::int as count from "user"
          where "isAnonymous" and "createdAt" > now() - interval '1 hour'`,
    })

    // Better Auth limits only its own HTTP route, which this app doesn't open.
    // The try is written down first, so many at once can't slip past the count.
    const limitTries = Effect.fn("Auth.limitTries")(function*(email: string) {
      yield* sql`insert into sign_in_tries ${sql.insert({ email })}`
      return (yield* triesOf(email)).count <= TRIES
    }, Effect.orDie)

    const forgetOldTries = Effect.orDie(
      sql`delete from sign_in_tries where at < now() - interval '15 minutes'`,
    )
    // Their sessions and jobs go with them.
    const forgetOldGuests = Effect.orDie(
      sql`delete from "user"
        where "isAnonymous" and "createdAt" < now() - interval '1 day'`,
    )

    return Auth.of({
      viewer: call((headers) => auth.api.getSession({ headers })).pipe(
        Effect.map((session) =>
          session === null
            ? undefined
            : { id: session.user.id, name: session.user.name }
        ),
        Effect.orDie,
      ),

      signUp: Effect.fn("Auth.signUp")(function*({ email, name, password }) {
        if (demo) {
          return yield* Form.invalid({ "": "Nobody signs up in this demo. Try it as a guest." })
        }
        const body = { email, name, password }
        yield* call((headers) => auth.api.signUpEmail({ body, headers })).pipe(
          Effect.catchTag("Refused", (refused) =>
            refused.code.startsWith("USER_ALREADY_EXISTS")
              ? Form.invalid({ email: "Already taken" })
              : Effect.die(refused)),
        )
      }),

      signIn: Effect.fn("Auth.signIn")(function*({ email, password }) {
        const who = email.toLowerCase()
        yield* Seam.after(forgetOldTries)
        if (!(yield* limitTries(who))) {
          return yield* Form.invalid({ "": "Too many tries. Wait 15 minutes." })
        }
        const body = { email, password }
        yield* call((headers) => auth.api.signInEmail({ body, headers })).pipe(
          // Never say which of the two is wrong.
          Effect.catchTag("Refused", () =>
            Form.invalid({ "": "Wrong email or password" })),
        )
        yield* Effect.orDie(
          sql`delete from sign_in_tries where email = ${who}`,
        )
      }),

      signInAsGuest: Effect.gen(function*() {
        if (!demo) return yield* Effect.die(new Error("Guests are for the demo"))
        yield* Seam.after(forgetOldGuests)
        const { count } = yield* Effect.orDie(newGuests(undefined))
        if (count >= GUESTS_AN_HOUR) return yield* new TooManyGuests()
        yield* call((headers) => auth.api.signInAnonymous({ headers })).pipe(
          Effect.orDie,
        )
      }),

      signOut: call((headers) => auth.api.signOut({ headers })).pipe(
        Effect.orDie,
        Effect.asVoid,
      ),
    })
  }),
)

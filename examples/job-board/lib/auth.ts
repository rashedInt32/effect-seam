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
import { DatabaseUrl, orErrorPage } from "@/lib/database"
import { Demo, GUESTS } from "@/lib/demo"
import { Limits } from "@/lib/limits"

export interface User {
  readonly id: string
  readonly name: string
}

export class TooManyGuests
  extends Schema.TaggedError<TooManyGuests>()("TooManyGuests", {})
{}

/** The database can't say who is asking. */
export class SignInDown
  extends Schema.TaggedError<SignInDown>()("SignInDown", { code: Schema.String })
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
  readonly viewer: FromRequest<User | undefined, SignInDown>
  readonly signUp: (
    person: Credentials & { readonly name: string },
  ) => FromRequest<void, Form.Invalid<"" | "email">>
  readonly signIn: (
    credentials: Credentials,
  ) => FromRequest<void, Form.Invalid<"">>
  /** Only in the demo. An account with no email, gone after a day. */
  readonly signInAsGuest: FromRequest<void, TooManyGuests>
  readonly signOut: FromRequest<void>
  /** Deletes what is too old to keep. Cheap, so it runs after some requests. */
  readonly tidy: Effect.Effect<void>
}>()("app/Auth") {}

const DAY = 24 * 60 * 60
const NO_EMAIL = "No emails in this demo. Try it as a guest."

const makeBetterAuth = (
  { database, demo, baseURL, secret }: {
    readonly database: Pool
    readonly secret: string
    readonly baseURL: string
    readonly demo: boolean
  },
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
    const auth = makeBetterAuth({
      database: pool,
      secret: Redacted.value(secret),
      baseURL,
      demo,
    })

    const countGuests = SqlSchema.findOne({
      Request: Schema.Void,
      Result: Schema.Struct({ count: Schema.Int }),
      execute: () =>
        sql`select count(*)::int as count from "user" where "isAnonymous"`,
    })
    // Their jobs go with them.
    const forgetOldGuests = orErrorPage(
      sql`delete from "user"
        where "isAnonymous" and "createdAt" < now() - interval '1 day'`,
    )
    const tidy = Effect.andThen(
      limits.forgetOld,
      demo ? Effect.asVoid(forgetOldGuests) : Effect.void,
    )

    return Auth.of({
      tidy,

      viewer: call((headers) => auth.api.getSession({ headers })).pipe(
        Effect.map((session) =>
          session === null
            ? undefined
            : { id: session.user.id, name: session.user.name }
        ),
        Effect.catchTag("Refused", ({ code }) =>
          Effect.fail(new SignInDown({ code }))),
      ),

      signUp: Effect.fn("Auth.signUp")(function*({ email, name, password }) {
        if (demo) return yield* Form.invalid({ "": NO_EMAIL })
        const visitor = yield* limits.visitor
        if (!(yield* limits.allow(`sign-up ${visitor}`, { tries: 20, minutes: 60 }))) {
          return yield* Form.invalid({ "": "Too many tries. Come back in an hour." })
        }
        const body = { email, name, password }
        yield* call((headers) => auth.api.signUpEmail({ body, headers })).pipe(
          Effect.catchTag("Refused", (refused) => {
            switch (refused.code) {
              case "USER_ALREADY_EXISTS":
              case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
              // Two sign-ups at once, and this one came second.
              case "FAILED_TO_CREATE_USER":
                return Form.invalid({ email: "Already taken" })
              // It is stricter about an address than our schema.
              case "INVALID_EMAIL":
              case "VALIDATION_ERROR":
                return Form.invalid({ email: "Must be an email address" })
              default:
                return Effect.die(refused)
            }
          }),
        )
      }),

      // Better Auth limits only its own HTTP route, which this app doesn't
      // open. Ten tries are for one visitor, so a stranger can't lock you out.
      // A hundred are for everyone together, against many who guess at once.
      signIn: Effect.fn("Auth.signIn")(function*({ email, password }) {
        if (demo) return yield* Form.invalid({ "": NO_EMAIL })
        yield* Seam.after(tidy)
        const who = `sign-in ${email.toLowerCase()}`
        const mine = `${who} ${yield* limits.visitor}`
        const allowed = (yield* limits.allow(mine, { tries: 10, minutes: 15 })) &&
          (yield* limits.allow(who, { tries: 100, minutes: 15 }))
        if (!allowed) {
          return yield* Form.invalid({ "": "Too many tries. Wait 15 minutes." })
        }
        const body = { email, password }
        yield* call((headers) => auth.api.signInEmail({ body, headers })).pipe(
          // Never say which of the two is wrong.
          Effect.catchTag("Refused", () =>
            Form.invalid({ "": "Wrong email or password" })),
        )
        yield* limits.forget(mine)
      }),

      signInAsGuest: Effect.gen(function*() {
        if (!demo) return yield* Effect.die(new Error("Guests are for the demo"))
        yield* tidy
        const visitor = yield* limits.visitor
        const { count } = yield* orErrorPage(countGuests(undefined))
        if (
          count >= GUESTS ||
          !(yield* limits.allow(`guest ${visitor}`, { tries: 20, minutes: 60 }))
        ) {
          return yield* new TooManyGuests()
        }
        yield* call((headers) => auth.api.signInAnonymous({ headers })).pipe(
          Effect.catchTag("Refused", (refused) =>
            // A guest already, as in a second tab.
            refused.code.startsWith("ANONYMOUS_USERS_CANNOT_SIGN_IN_AGAIN")
              ? Effect.void
              : Effect.die(refused)),
        )
      }),

      signOut: call((headers) => auth.api.signOut({ headers })).pipe(
        Effect.orDie,
        Effect.asVoid,
      ),
    })
  }),
)

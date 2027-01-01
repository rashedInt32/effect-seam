// Each case is one mistake. The comment above it names the message seam's
// types must give. test/type-errors.test.ts compiles this file and checks.
import { Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Form, Nav, Seam } from "../../src/index.ts"
import { App, CurrentUser, Jobs, Mailer, QueueFull, Secret } from "./app.ts"

// expect: seam: the app layer does not provide
export const MissingService = App.page(Effect.fn(function*() {
  yield* Mailer
  return <p />
}))

// expect: seam: cookie writes need an action or a route handler
export const CookieInPage = App.page(Effect.fn(function*() {
  yield* Seam.setCookie("a", "b")
  return <p />
}))

// expect: seam: cache invalidation needs an action or a route handler
export const CacheInPage = App.page(Effect.fn(function*() {
  yield* Seam.revalidatePath("/")
  return <p />
}))

// expect: seam: updateTag and refresh need an action
export const UpdateTagInRoute = App.route(Effect.fn(function*() {
  yield* Seam.updateTag("jobs")
  return new Response()
}))

// expect: seam: the app layer does not provide
export const MissingInAction = App.action(Effect.fn(function*() {
  yield* Mailer
}))

// expect: seam: list this error in `errors`, or hide it with Effect.orDie
export const Undeclared = App.action({ errors: [QueueFull] }, Effect.fn(function*() {
  return yield* new Secret({ detail: "x" })
}))

// expect: seam: list this error in `errors`, or hide it with Effect.orDie
export const NoErrorsOption = App.action(Effect.fn(function*() {
  return yield* new QueueFull({ retryAfterMs: 1 })
}))

// expect: seam: a guard may fail only with a Nav navigation
export const GuardFails = App.with(CurrentUser, Effect.fail(new Secret({ detail: "x" })))

// expect: seam: the app layer does not provide
export const GuardMissing = App.with(CurrentUser, Effect.as(Mailer, CurrentUser.of({ name: "x" })))

// expect: seam: cookie writes need an action or a route handler
export const GuardWrites = App.with(Seam.setCookie("a", "b"))

// expect: seam: the app layer does not provide
export const Unguarded = App.page(Effect.fn(function*() {
  yield* CurrentUser
  return <p />
}))

// These compile.
const SignedIn = App.with(CurrentUser, Effect.succeed(CurrentUser.of({ name: "a" })))
export const GuardedPage = SignedIn.page(Effect.fn(function*() {
  const user = yield* CurrentUser
  return <p>{user.name}</p>
}))
export const Chained = SignedIn.with(Effect.flatMap(CurrentUser, (user) => user.name === "root" ? Effect.void : Nav.forbidden))
export const ChainedAction = Chained.action(Effect.fn(function*() {
  const user = yield* CurrentUser
  yield* Seam.setCookie("seen", user.name)
}))
export const GuardRedirects = App.with(CurrentUser, Nav.redirect("/login"))
export const Declared = App.action({ errors: [QueueFull] }, Effect.fn(function*() {
  return yield* new QueueFull({ retryAfterMs: 1 })
}))
export const Hidden = App.action(Effect.fn(function*() {
  return yield* Effect.orDie(Effect.fail(new Secret({ detail: "x" })))
}))
export const Navigates = App.action(Effect.fn(function*() {
  return yield* Nav.redirect("/")
}))

// expect: seam: updateTag and refresh need an action
export const RefreshInRoute = App.route(Effect.as(Seam.refresh, new Response()))

// expect: Property 'analytics' does not exist on type
export const UndeclaredSlot = App.layout({ slots: ["team"] }, ({ analytics }) => Effect.succeed(analytics))

// expect: 'sMaxAge' does not exist in type 'CacheCommon & { readonly visibility: "private"; }'
export const PrivateSharedAge = Seam.cacheControl({ visibility: "private", sMaxAge: "1 minute" })

// expect: Type 'number' is not assignable to type 'CacheAge | undefined'
export const BareNumberAge = Seam.cacheControl({ visibility: "public", maxAge: 60 })

// expect: Property 'visibility' is missing
export const NoVisibility = Seam.cacheControl({ maxAge: "1 minute" })

// expect: 'noStore' does not exist in type
export const NoStoreWithAge = Seam.cacheControl({ noStore: true, maxAge: "1 minute" })

// App.api checks what each request needs, not only what the layer needs to build.
class MailApi extends HttpApi.make("mail").add(
  HttpApiGroup.make("mail").add(HttpApiEndpoint.get("send", "/send", { success: Schema.String })),
) {}
const mailRoutes = <R,>(send: Effect.Effect<string, never, R>) =>
  HttpApiBuilder.layer(MailApi).pipe(Layer.provide(HttpApiBuilder.group(MailApi, "mail", (handlers) => handlers.handle("send", () => send))))
const mailMissing = mailRoutes(Effect.as(Mailer.use((mailer) => mailer.send), "sent"))
const mailProvided = mailRoutes(Effect.map(Jobs.use((jobs) => jobs.count), String))
const routeMissing = HttpRouter.add("GET", "/x", Effect.as(Mailer.use((mailer) => mailer.send), HttpServerResponse.empty()))
const routeProvided = HttpRouter.add("GET", "/x", Effect.as(Jobs.use((jobs) => jobs.count), HttpServerResponse.empty()))
const middlewareMissing = HttpRouter.middleware((next) => Effect.andThen(Mailer.use((mailer) => mailer.send), next), { global: true })
const readsHeader = HttpRouter.add("GET", "/x", Effect.map(Seam.header("x-who"), (who) => HttpServerResponse.text(who ?? "")))

// expect: seam: the app layer does not provide
export const RouterMissing = App.api(routeMissing)

// expect: seam: the app layer does not provide
export const HttpApiMissing = App.api(mailMissing)

// expect: seam: the app layer does not provide
export const MiddlewareMissing = App.api(Layer.merge(routeProvided, middlewareMissing))

// expect: seam: the app layer does not provide
export const ApiReadsHeader = App.api(readsHeader)

export const RouterProvided = App.api(routeProvided)
export const HttpApiProvided = App.api(mailProvided)
export const Both = App.api(Layer.merge(routeProvided, mailProvided))
// An annotation with Seam.ApiProvided hides what each request needs, so it is not checked.
const annotated: Layer.Layer<never, never, Jobs | Seam.ApiProvided> = Layer.merge(routeProvided, mailProvided)
export const Annotated = App.api(annotated)

// Seam.headers fits what takes a Headers, as auth SDKs do.
declare const getSession: (options: { readonly headers: Headers }) => Promise<{ readonly user: string }>
export const AuthCall = App.page(Effect.gen(function*() {
  const headers = yield* Seam.headers
  const session = yield* Effect.promise(() => getSession({ headers }))
  return <p>{session.user}{new Headers(headers).get("x-who")}</p>
}))

const SignUp = Schema.Struct({ email: Schema.String, address: Schema.Struct({ zip: Schema.String }) })

// expect: seam: the input has no such field
export const MisspelledField = App.action({ input: SignUp }, Effect.fn(function*() {
  return yield* Form.invalid({ emial: "Taken" })
}))

// expect: seam: the input has no such field
export const MisspelledBesideRight = App.action({ input: SignUp, errors: [QueueFull] }, Effect.fn(function*({ email }) {
  if (email === "") return yield* Form.invalid({ email: "Taken", "adress[zip]": "No" })
  return yield* new QueueFull({ retryAfterMs: 1 })
}))

// expect: seam: the input has no such field
export const MisspelledInRoute = App.route({ body: SignUp }, Effect.fn(function*() {
  return yield* Form.invalid({ emial: "Taken" })
}))

// expect: seam: Form.invalid needs an `input` schema
export const BlamesNoInput = App.action(Effect.fn(function*() {
  return yield* Form.invalid({ email: "Taken" })
}))

// expect: seam: Form.invalid needs an `input` schema
export const BlamesNoInputBesideErrors = App.action({ errors: [QueueFull] }, Effect.fn(function*() {
  return yield* Form.invalid({ "": "Closed" })
}))

// expect: seam: list this error in `errors`, or hide it with Effect.orDie
export const BlamesAndHides = App.action({ input: SignUp }, Effect.fn(function*({ email }) {
  if (email === "") return yield* Form.invalid({ email: "Taken" })
  return yield* new QueueFull({ retryAfterMs: 1 })
}))

// expect: seam: a guard may fail only with a Nav navigation
export const GuardBlames = App.with(Form.invalid({ "": "Closed" }))

const wrongOne = { emial: "Taken" } as const
const wrongTwo = { emali: "Taken" } as const
// expect: seam: the input has no such field
export const MisspelledInEither = App.action({ input: SignUp }, Effect.fn(function*({ email }) {
  return yield* Form.invalid(email === "" ? wrongOne : wrongTwo)
}))

class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  issues: Schema.Array(Schema.Struct({ path: Schema.Array(Schema.String), message: Schema.String })),
}) {}
// expect: seam: list this error in `errors`, or hide it with Effect.orDie
export const OwnErrorWithOurTag = App.action({ input: SignUp }, Effect.fn(function*() {
  return yield* new InvalidInput({ issues: [] })
}))

// These compile.
const wide: Seam.ActionOptions = { input: SignUp }
export const BlamesWithWideOptions = App.action(wide, Effect.fn(function*() {
  return yield* Form.invalid({ email: "Taken" })
}))
const claim = (_email: string): Effect.Effect<void, Form.Invalid<"email">> => Form.invalid({ email: "Taken" })
export const BlamesInService = App.action({ input: SignUp }, ({ email }) => claim(email))
export const Blames = App.action({ input: SignUp, errors: [QueueFull] }, Effect.fn(function*({ email }) {
  if (email === "a") return yield* Form.invalid({ email: "Taken", "address[zip]": ["Too short", "No such place"], "": undefined })
  if (email === "b") return yield* new QueueFull({ retryAfterMs: 1 })
  // Names that come from elsewhere, such as a payment provider's answer.
  if (email === "c") return yield* Form.invalid({} as Record<string, string>)
  return email.length
}))
export const BlamesQuery = App.route({ searchParams: Schema.Struct({ page: Schema.Int }), body: SignUp }, () =>
  Form.invalid({ page: "No such page", email: "Taken" }))
export const BlamesOwnBody = App.route(Effect.fn(function*(request) {
  return request.body === null ? yield* Form.invalid({ anything: "Required" }) : new Response()
}))

// Each case is one mistake. The comment above it names the message seam's
// types must give. test/type-errors.test.ts compiles this file and checks.
import { Effect } from "effect"
import { Nav, Seam } from "../../src/index.ts"
import { App, CurrentUser, Mailer, QueueFull, Secret } from "./app.ts"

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

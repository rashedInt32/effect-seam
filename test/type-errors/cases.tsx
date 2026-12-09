// Each case is one mistake. The comment above it names the message seam's
// types must give. test/type-errors.test.ts compiles this file and checks.
import { Effect } from "effect"
import { Nav, Seam } from "../../src/index.ts"
import { App, Mailer, QueueFull, Secret } from "./app.ts"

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

// These compile.
export const Declared = App.action({ errors: [QueueFull] }, Effect.fn(function*() {
  return yield* new QueueFull({ retryAfterMs: 1 })
}))
export const Hidden = App.action(Effect.fn(function*() {
  return yield* Effect.orDie(Effect.fail(new Secret({ detail: "x" })))
}))
export const Navigates = App.action(Effect.fn(function*() {
  return yield* Nav.redirect("/")
}))

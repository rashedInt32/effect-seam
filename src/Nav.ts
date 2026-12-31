/**
 * Navigation as typed failures.
 *
 * Next.js navigates by throwing special errors. Inside an Effect those throws
 * become defects that `catchDefect`, `catchCause` or `tryPromise` can swallow.
 * `Nav` turns navigation into a typed failure instead. seam performs the real
 * Next.js navigation after the Effect finishes, outside the fiber.
 *
 * @since 0.1.0
 */
import { Effect, ErrorReporter, Predicate, Schema } from "effect"

/**
 * The kind of navigation requested.
 *
 * @since 0.1.0
 */
export const NavigationKind = Schema.Literals([
  "redirect",
  "permanentRedirect",
  "notFound",
  "forbidden",
  "unauthorized",
])

/**
 * The typed failure behind every `Nav` function. Handle other errors with
 * `Effect.catchTag` so this one passes through untouched.
 *
 * @since 0.1.0
 */
export class Navigation extends Schema.TaggedError<Navigation>()("Navigation", {
  kind: NavigationKind,
  url: Schema.optional(Schema.String),
  replace: Schema.optional(Schema.Boolean),
}) {
  /** Tells Effect's own `ErrorReporter` that a navigation is not an error. */
  override get [ErrorReporter.ignore]() {
    return true as const
  }
}

/**
 * Checks whether a value is a seam `Navigation` failure. Matches by `_tag`, so
 * it works across module copies. Only an `Error` matches, so a plain object
 * shaped like one, such as parsed JSON, never navigates.
 *
 * @since 0.1.0
 */
export const isNavigation = (u: unknown): u is Navigation =>
  u instanceof Error && Predicate.hasProperty(u, "_tag") && u._tag === "Navigation" && Predicate.hasProperty(u, "kind")

const redirectTo = (kind: "redirect" | "permanentRedirect") =>
(url: string, options?: { readonly replace?: boolean | undefined }): Effect.Effect<never, Navigation> =>
  Effect.fail(new Navigation(options?.replace === undefined ? { kind, url } : { kind, url, replace: options.replace }))

/**
 * Redirects with a 307 from pages, layouts and route handlers. A route handler
 * answers a form post with 303 instead, as Next does, so the browser does not
 * post the form again. In a server action the client navigates.
 *
 * Next picks the history entry: a push from a server action, a replace
 * elsewhere. Pass `{ replace: true }` or `{ replace: false }` to choose.
 *
 * @since 0.1.0
 */
export const redirect = redirectTo("redirect")

/**
 * Redirects with a 308.
 *
 * @since 0.1.0
 */
export const permanentRedirect = redirectTo("permanentRedirect")

/**
 * Renders the closest `not-found.tsx`, or answers 404 from a route handler.
 *
 * @since 0.1.0
 */
export const notFound: Effect.Effect<never, Navigation> = Effect.failSync(() => new Navigation({ kind: "notFound" }))

/**
 * Renders the closest `forbidden.tsx`, or answers 403 from a route handler.
 * Everything but route handlers needs `experimental.authInterrupts: true` in
 * `next.config`: pages, layouts, components, actions and guards.
 *
 * @since 0.1.0
 */
export const forbidden: Effect.Effect<never, Navigation> = Effect.failSync(() => new Navigation({ kind: "forbidden" }))

/**
 * Renders the closest `unauthorized.tsx`, or answers 401 from a route handler.
 * Everything but route handlers needs `experimental.authInterrupts: true` in
 * `next.config`: pages, layouts, components, actions and guards.
 *
 * @since 0.1.0
 */
export const unauthorized: Effect.Effect<never, Navigation> = Effect.failSync(() => new Navigation({ kind: "unauthorized" }))

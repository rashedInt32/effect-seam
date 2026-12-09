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
import { Effect, Predicate, Schema } from "effect"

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
}) {}

/**
 * Checks whether a value is a seam `Navigation` failure. Matches by `_tag`, so
 * it works across module copies.
 *
 * @since 0.1.0
 */
export const isNavigation = (u: unknown): u is Navigation =>
  Predicate.hasProperty(u, "_tag") && u._tag === "Navigation" && Predicate.hasProperty(u, "kind")

/**
 * Redirects with a 307 from pages, layouts and route handlers. In a server
 * action the client navigates. Pass `{ replace: true }` to replace the history
 * entry instead of pushing.
 *
 * @since 0.1.0
 */
export const redirect = (
  url: string,
  options?: { readonly replace?: boolean },
): Effect.Effect<never, Navigation> =>
  Effect.fail(
    new Navigation(
      options?.replace === undefined ? { kind: "redirect", url } : { kind: "redirect", url, replace: options.replace },
    ),
  )

/**
 * Redirects with a 308.
 *
 * @since 0.1.0
 */
export const permanentRedirect = (
  url: string,
  options?: { readonly replace?: boolean },
): Effect.Effect<never, Navigation> =>
  Effect.fail(
    new Navigation(
      options?.replace === undefined
        ? { kind: "permanentRedirect", url }
        : { kind: "permanentRedirect", url, replace: options.replace },
    ),
  )

/**
 * Renders the closest `not-found.tsx`, or answers 404 from a route handler.
 *
 * @since 0.1.0
 */
export const notFound: Effect.Effect<never, Navigation> = Effect.suspend(() =>
  Effect.fail(new Navigation({ kind: "notFound" }))
)

/**
 * Renders the closest `forbidden.tsx`, or answers 403 from a route handler.
 * Pages need `experimental.authInterrupts: true` in `next.config`.
 *
 * @since 0.1.0
 */
export const forbidden: Effect.Effect<never, Navigation> = Effect.suspend(() =>
  Effect.fail(new Navigation({ kind: "forbidden" }))
)

/**
 * Renders the closest `unauthorized.tsx`, or answers 401 from a route handler.
 * Pages need `experimental.authInterrupts: true` in `next.config`.
 *
 * @since 0.1.0
 */
export const unauthorized: Effect.Effect<never, Navigation> = Effect.suspend(() =>
  Effect.fail(new Navigation({ kind: "unauthorized" }))
)

/**
 * What every entry point shares: its two call shapes, its guards, and running
 * its Effect on the app's slot with the request services for its scope.
 */
import { Context, Effect, type Exit } from "effect"
import { scheduleAfter } from "../After.ts"
import type { Handler } from "../App.ts"
import { ActionResponse, CacheWriter, liveActionResponse, liveCacheWriter } from "../Cache.ts"
import { CookieWriter, liveCookieWriter, liveRequestContext, type Origin, RequestContext } from "../Request.ts"
import * as Runtime from "./runtime.ts"
import type { Snapshot } from "./snapshot.ts"

/** Runs an app's guards around an entry's Effect. The base app has none. */
export type Guards = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, unknown, unknown>
export const unguarded: Guards = (effect) => effect

export const toEffect = <Props, A, E, R>(handler: Handler<Props, A, E, R>, props: Props): Effect.Effect<A, E, R> =>
  Effect.isEffect(handler) ? handler : Effect.suspend(() => handler(props))

/** What a call may do: render, or also write cookies and the cache, or also shape an action's response. */
type Scope = "render" | "route" | "action"

/**
 * Adds the request services for one call in a single context update. Each
 * `provideService` is its own update, about 0.4 µs per request, and merging a
 * prebuilt context costs more than adding to the fiber's.
 * `Seam.after` needs the slot, so they are built once the slot is known.
 * `origin` is the request of a route.
 */
export const withRequestServices = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  scope: Scope,
  snap: Snapshot,
  slot: Runtime.Slot,
  origin?: Origin,
): Effect.Effect<A, E, unknown> =>
  Effect.updateContext(effect as Effect.Effect<A, E, unknown>, (context: Context.Context<unknown>): Context.Context<unknown> => {
    let services = Context.add(context, RequestContext, liveRequestContext(snap, scheduleAfter(snap, slot), origin))
    if (scope === "render") return services
    services = Context.add(Context.add(services, CookieWriter, liveCookieWriter(snap, origin)), CacheWriter, liveCacheWriter(snap))
    return scope === "action" ? Context.add(services, ActionResponse, liveActionResponse(snap)) : services
  })

/** Runs a call on its slot, with the request services for its scope. */
export const runExit = <A, E, R>(
  key: string,
  snap: Snapshot,
  effect: Effect.Effect<A, E, R>,
  scope: Scope = "render",
): Promise<Exit.Exit<A, unknown>> =>
  Runtime.withSlot(key, (slot, runtime) =>
    runtime.runPromiseExit(
      withRequestServices(effect, scope, snap, slot),
    ))

/** An entry point's two call shapes: `(handler)` or `(options, handler)`. */
export const split = <O, H>(optionsOrHandler: O | H, maybeHandler: H | undefined): readonly [O, H] =>
  maybeHandler === undefined ? [{} as O, optionsOrHandler as H] : [optionsOrHandler as O, maybeHandler]

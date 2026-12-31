import { Context, Effect, Layer } from "effect"
import { log } from "./log"

/** Logs a tick every 20 ms until it is interrupted. */
const ticking = (id: string) =>
  Effect.sync(() => log({ ev: "fork-tick", id })).pipe(Effect.andThen(Effect.sleep("20 millis")), Effect.forever)

/** Forks a ticker as a child of the caller, waits for a few ticks, and leaves it running. */
export const leaveTicking = (id: string) => Effect.andThen(Effect.forkChild(ticking(id)), Effect.sleep("70 millis"))

/** The same from a service, whose code belongs to the module copy that built the layer. */
export class Ticker extends Context.Service<Ticker, {
  readonly leaveTicking: (id: string) => Effect.Effect<void>
}>()("fixture/Ticker") {}

export const TickerLive = Layer.succeed(Ticker, Ticker.of({ leaveTicking }))

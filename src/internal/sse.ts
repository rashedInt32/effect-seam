/**
 * `Seam.sse`: a Stream and a schema in, a `text/event-stream` Response out.
 * See SPEC D18.
 */
import { Duration, Effect, type Scope, Schema, Stream } from "effect"
import { dataCodec } from "./sseData.ts"
import { isQuiet, report } from "./observe.ts"

/** A comment frame. Sent once the stream has subscribed, it flushes the headers. */
const OPENED = ": connected\n\n"

/** A comment frame the browser ignores. Sent each `keepAlive` interval. */
const KEEP_ALIVE = ": keep-alive\n\n"

/** @since 0.2.0 */
export interface SseOptions {
  /** Extra response headers. They override seam's defaults. */
  readonly headers?: HeadersInit | undefined
  /**
   * How often to send a comment frame, so a proxy does not drop a quiet
   * connection at its idle timeout. An Effect duration. Default
   * `"15 seconds"`. `false` sends none.
   *
   * @since 0.3.0
   */
  readonly keepAlive?: Duration.Duration | `${number} ${Duration.Unit}` | false | undefined
}

/** The keep-alive interval, or `undefined` for none. A bare number would be milliseconds, so it is refused. */
const keepAliveOf = (keepAlive: SseOptions["keepAlive"]): Duration.Duration | undefined => {
  if (keepAlive === false) return undefined
  const given: unknown = keepAlive ?? "15 seconds"
  let interval: Duration.Duration | undefined
  try {
    interval = typeof given === "number" ? undefined : Duration.fromInputUnsafe(given as Duration.Input)
  } catch {
    interval = undefined
  }
  if (interval === undefined || !Duration.isFinite(interval) || Duration.toMillis(interval) <= 0) {
    throw new Error(`seam: sse keepAlive must be a duration above zero, such as "15 seconds", or false. Got ${String(given)}.`)
  }
  return interval
}

/**
 * Answers a route with server-sent events: each value goes out as one
 * `data:` frame holding its JSON encoding under `schema`. Decode them in the
 * browser with `Sse.listen` or `Sse.decoder` from `effect-seam/client`, using
 * the same schema.
 *
 * - `events` is a Stream, or a scoped Effect that subscribes and returns one,
 *   such as `PubSub.subscribe`. With the Effect, the opening comment goes out
 *   once it has run, so a client that has the headers is already subscribed.
 * - When the client leaves, the stream is interrupted and its finalizers run.
 * - A failure after the response started ends the stream. It is logged and
 *   reported as entry `"route"`. The browser then reconnects.
 * - A comment frame goes out every 15 seconds, so a proxy keeps a quiet
 *   connection open. Set `keepAlive` to change the interval or turn it off.
 *
 * @example
 * export const GET = App.route(Effect.gen(function*() {
 *   const jobs = yield* Jobs
 *   return yield* Seam.sse(jobs.subscribe, Job)
 * }))
 *
 * @since 0.2.0
 */
export const sse: {
  <S extends Schema.Constraint, E, R>(
    events: Stream.Stream<S["Type"], E, R>,
    schema: S,
    options?: SseOptions,
  ): Effect.Effect<Response, never, R | S["EncodingServices"]>
  <S extends Schema.Constraint, E, R, E2, R2>(
    subscribe: Effect.Effect<Stream.Stream<S["Type"], E, R>, E2, R2>,
    schema: S,
    options?: SseOptions,
  ): Effect.Effect<Response, never, R | Exclude<R2, Scope.Scope> | S["EncodingServices"]>
} = (
  events: Stream.Stream<unknown, unknown, unknown> | Effect.Effect<Stream.Stream<unknown, unknown, unknown>, unknown, unknown>,
  schema: Schema.Constraint,
  options: SseOptions = {},
): Effect.Effect<Response, never, any> => {
  const encode = Schema.encodeEffect(dataCodec(schema))
  const interval = keepAliveOf(options.keepAlive)
  const frames = (stream: Stream.Stream<unknown, unknown, unknown>) => {
    const data = Stream.mapEffect(stream, (value) => Effect.map(encode(value), (json) => `data: ${json}\n\n`))
    // The first tick is immediate, and the opening comment already covers it. The beats end with the data.
    const beats = interval === undefined
      ? undefined
      : Stream.tick(interval).pipe(Stream.drop(1), Stream.map(() => KEEP_ALIVE))
    return Stream.concat(
      Stream.make(OPENED),
      beats === undefined ? data : Stream.merge(data, beats, { haltStrategy: "left" }),
    )
  }
  // A subscription runs before the opening comment, so a client that has the
  // headers never misses an event published right after.
  const framed = (Stream.isStream(events) ? frames(events) : Stream.unwrap(Effect.map(events, frames))).pipe(
    // The response has started, so a failure can only end the stream. The browser reconnects.
    Stream.catchCause((cause) => isQuiet(cause) ? Stream.empty : Stream.fromEffectDrain(report("route", cause, true))),
  )
  const headers = new Headers({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  })
  new Headers(options.headers).forEach((value, name) => headers.set(name, value))
  return Effect.map(
    Stream.toReadableStreamEffect(Stream.encodeText(framed)),
    (body) => new Response(body, { headers }),
  )
}

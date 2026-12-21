/**
 * Decodes server-sent events from `Seam.sse` in the browser, with the schema
 * the server encoded them with. Client-safe.
 *
 * @since 0.2.0
 */
import { Option, Schema } from "effect"
import { dataCodec } from "./internal/sseData.ts"

/**
 * Turns an event's `data` into a value of `schema`. Text that is not JSON, or
 * JSON that does not match, gives `Option.none()`.
 *
 * @example
 * const decodeJob = Sse.decoder(Job)
 * source.onmessage = (event) => Option.map(decodeJob(event.data), addJob)
 *
 * @since 0.2.0
 */
export const decoder = <S extends Schema.ConstraintDecoder<unknown>>(schema: S): (data: string) => Option.Option<S["Type"]> =>
  Schema.decodeUnknownOption(dataCodec(schema)) as (data: string) => Option.Option<S["Type"]>

/** @since 0.2.0 */
export interface ListenOptions {
  /** Called with the raw `data` of an event that does not decode. */
  readonly onInvalid?: ((data: string) => void) | undefined
  /**
   * Called when the connection drops or cannot open. The browser reconnects
   * on its own, so use this to show a state, not to retry.
   *
   * @since 0.3.0
   */
  readonly onError?: ((event: Event) => void) | undefined
  /** Sends cookies to another origin. Same-origin requests send them anyway. */
  readonly withCredentials?: boolean | undefined
}

/**
 * Opens an `EventSource` on `url` and calls `onEvent` with each decoded value.
 * The browser reconnects on its own after a dropped connection. Returns a
 * function that closes the source, which fits a `useEffect` cleanup.
 *
 * @example
 * useEffect(() => Sse.listen("/api/jobs/stream", Job, (job) => setJobs((all) => [...all, job])), [])
 *
 * @since 0.2.0
 */
export const listen = <S extends Schema.ConstraintDecoder<unknown>>(
  url: string,
  schema: S,
  onEvent: (value: S["Type"]) => void,
  options: ListenOptions = {},
): () => void => {
  const decode = decoder(schema)
  const source = new EventSource(url, { withCredentials: options.withCredentials === true })
  source.onmessage = (event: MessageEvent<string>) => {
    const value = decode(event.data)
    if (Option.isSome(value)) onEvent(value.value)
    else options.onInvalid?.(event.data)
  }
  if (options.onError !== undefined) source.onerror = options.onError
  return () => source.close()
}

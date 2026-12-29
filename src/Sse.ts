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
   * Called when the connection drops or cannot open, once per failed try.
   * `listen` connects again on its own, so use this to show a state, not to
   * retry. The browser does not say why a connection failed, so `listen` also
   * keeps trying after a 401. Call the function `listen` returned to stop.
   *
   * @since 0.3.0
   */
  readonly onError?: ((event: Event) => void) | undefined
  /** Sends cookies to another origin. Same-origin requests send them anyway. */
  readonly withCredentials?: boolean | undefined
}

/** `EventSource.CLOSED`, as a literal, since a test's fake EventSource may not define it. */
const CLOSED = 2

/** How long to wait before reopening a source the browser gave up on. Each failed try doubles it. */
const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 30_000

/**
 * Opens an `EventSource` on `url` and calls `onEvent` with each decoded value.
 * Returns a function that closes it, which fits a `useEffect` cleanup.
 *
 * It stays connected until closed. The browser reconnects a dropped
 * connection, but gives up when the server answers anything but 200, such as
 * the 503 an instance answers while a deploy shuts it down. `listen` then
 * opens a new one, after 1 second at most. The wait doubles with each failed
 * try, up to 30 seconds, and up to half of it is random, so the clients of one
 * instance do not all return at once.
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
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const open = (): EventSource => {
    const opened = new EventSource(url, { withCredentials: options.withCredentials === true })
    opened.onopen = () => {
      failures = 0
    }
    opened.onmessage = (event: MessageEvent<string>) => {
      const value = decode(event.data)
      if (Option.isSome(value)) onEvent(value.value)
      else options.onInvalid?.(event.data)
    }
    opened.onerror = (event) => {
      if (opened.readyState === CLOSED) {
        const wait = Math.min(FIRST_WAIT_MS * 2 ** failures++, LONGEST_WAIT_MS)
        timer = setTimeout(() => {
          source = open()
        }, wait / 2 + Math.random() * wait / 2)
      }
      // Last, so a close from inside it cancels the timer.
      options.onError?.(event)
    }
    return opened
  }
  let source = open()
  return () => {
    clearTimeout(timer)
    source.close()
  }
}

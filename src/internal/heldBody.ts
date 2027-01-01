/**
 * Response bodies that outlive the call that made them. A streaming body
 * holds its slot until it ends, so the runtime's services stay open under it.
 * See SPEC D1 and D24.
 */
import { hold, type HeldBody, type Slot, track } from "./runtime.ts"
import { help } from "./help.ts"

const isEventStream = (response: Response): boolean =>
  (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/event-stream")

/** How long a cancelled body's own cleanup may hold the slot. Tests shorten it. */
export const cancelGrace = { ms: 1_000 }

/** Runs `release` once, when `cancelled` settles or after `cancelGrace`, whichever comes first. */
const afterCancel = (cancelled: Promise<unknown>, release: () => void): void => {
  let done = false
  const once = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    release()
  }
  const timer = setTimeout(once, cancelGrace.ms)
  cancelled.then(once, once)
}

/**
 * Holds the slot until a response body finishes, so neither a dev reload nor
 * `App.dispose` disposes the runtime under a live stream. `release`, the
 * caller's own hold, runs once, when the hold ends, or at once when there is
 * nothing to hold.
 *
 * Next answers HEAD with the GET handler and never reads or cancels the body,
 * and it may drop the body of a client that already left. So for those the
 * body is cancelled at once, which ends its source, such as a `Seam.sse`
 * subscription, and nothing is held.
 *
 * A client that leaves or cancels ends the source first and releases after,
 * so the stream's own cleanup still sees its services. A source whose cancel
 * never settles is let go after `cancelGrace`, so it cannot block disposal.
 *
 * An event stream never ends, so it would hold a retired runtime forever and
 * keep serving its old services. Retiring the slot ends it instead, and
 * `EventSource` reconnects. One returned after that ends at once. Any other
 * body still open `staleBodyGrace` after a dev reload ends with an error, and
 * so does one still open when a dispose deadline passes.
 */
export const holdForBody = (
  slot: Slot,
  response: Response,
  request?: Request,
  callerRelease?: () => void,
): Response => {
  if (response.body === null) {
    callerRelease?.()
    return response
  }
  if (request?.method === "HEAD" || request?.signal.aborted === true) {
    // Held while the source's cleanup runs, since the caller's own hold ends when this returns.
    const releaseSlot = hold(slot)
    afterCancel(response.body.cancel(request.signal.reason), () => {
      callerRelease?.()
      releaseSlot()
    })
    return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>
  try {
    reader = response.body.getReader()
  } catch (error) {
    callerRelease?.()
    throw new Error(usedBody("the route"), { cause: error })
  }
  const releaseSlot = hold(slot)
  let untrack = () => {}
  let held = true
  const release = () => {
    if (!held) return
    held = false
    request?.signal.removeEventListener("abort", onAbort)
    untrack()
    callerRelease?.()
    releaseSlot()
  }
  /** Ends the source, and releases once its own cleanup ran, so that still sees its services. */
  const cancelSource = (reason: unknown): Promise<void> => {
    const cancelled = reader.cancel(reason)
    afterCancel(cancelled, release)
    return cancelled
  }
  const onAbort = () => void cancelSource(request?.signal.reason)
  request?.signal.addEventListener("abort", onAbort, { once: true })
  let ended = false
  let out: ReadableStreamDefaultController<Uint8Array> | undefined
  const entry: HeldBody = {
    eventStream: isEventStream(response),
    end: (how, why) => {
      if (!ended) {
        ended = true
        if (how === "close") out?.close()
        else out?.error(new Error(why))
      }
      void cancelSource(why)
    },
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      out = controller
    },
    async pull(controller) {
      try {
        const chunk = await reader.read()
        if (ended) return
        if (chunk.done) {
          ended = true
          controller.close()
          release()
        } else {
          controller.enqueue(chunk.value)
        }
      } catch (error) {
        if (!ended) {
          ended = true
          controller.error(error)
        }
        release()
      }
    },
    cancel(reason) {
      ended = true
      return cancelSource(reason)
    },
  })
  untrack = track(slot, entry)
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

const usedBody = (from: string) =>
  help(
    `seam: ${from} returned a Response whose body was already read or locked. A body can be sent once, ` +
      "so build the Response inside the Effect on each call, with Effect.sync(() => new Response(...)), not Effect.succeed.",
    "used-response",
  )

const describe = (value: unknown): string =>
  value === null || value === undefined ? String(value) : `${/^[aeiou]/.test(typeof value) ? "an" : "a"} ${typeof value}`

/**
 * Why a route's value cannot be sent, or `undefined` when it can: it is not a
 * Response, or its body was already read. Checked inside the route's program,
 * so the failure is logged and reported like any other. `from` names who gave it.
 */
export const unsendableResponse = (value: unknown, from = "the route"): string | undefined => {
  if (typeof value !== "object" || value === null || !("headers" in value) || !("body" in value)) {
    return help(`seam: ${from} returned ${describe(value)}, not a Response. Return one, such as Response.json(value).`, "not-a-response")
  }
  const { body, bodyUsed, status } = value as Response
  if (status === 0) return help(`seam: ${from} returned Response.error(), which has no status to send. Return a Response with one.`, "no-status")
  return bodyUsed || body?.locked === true ? usedBody(from) : undefined
}

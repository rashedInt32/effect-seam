/**
 * Turning a failed Exit into Next.js behavior. See SPEC D2 and D7.
 */
import { Cause, Context } from "effect"
import { isNavigation, type Navigation } from "../Nav.ts"
import { inDev, showIn } from "./devErrors.ts"
import { host, rethrowNext } from "./host.ts"
import { help } from "./help.ts"

/** Every error value in a cause, typed failures and defects, in order. */
export const causeValues = (cause: Cause.Cause<unknown>): ReadonlyArray<unknown> => {
  const values: Array<unknown> = []
  for (const reason of cause.reasons) {
    if (Cause.isFailReason(reason)) values.push(reason.error)
    else if (Cause.isDieReason(reason)) values.push(reason.defect)
  }
  return values
}

const HINTED = Symbol.for("effect-seam/hinted")

/**
 * Rewrites Effect's "Service not found" defect to name the app key and the
 * fix. The types check each App's layer, so at run time the likely cause is
 * two `Seam.make` calls sharing a key. The defect is a fresh error per
 * lookup, so editing it in place reaches the log, the reporter and the throw.
 */
export const hintMissingService = (cause: Cause.Cause<unknown>, key: string): void => {
  for (const reason of cause.reasons) {
    if (!Cause.isDieReason(reason)) continue
    const error = reason.defect
    if (!Context.isServiceNotFoundError(error) || !(error instanceof Error) || HINTED in error) continue
    const before = error.message
    error.message = help(
      `seam: the runtime for the key "${key}" has no ${String(error.key)}. ` +
        `If your types passed, another Seam.make call shares the key "${key}". ` +
        `Give each app its own key: Seam.make(layer, { key: "admin" }).`,
      "missing-service",
    )
    if (error.stack !== undefined) error.stack = error.stack.replace(before, error.message)
    Object.defineProperty(error, HINTED, { value: true })
  }
}

export const findNavigation = (cause: Cause.Cause<unknown>): Navigation | undefined =>
  causeValues(cause).find(isNavigation)

/**
 * Performs a seam navigation through Next.js. Next throws, so this never
 * returns. Inside `SeamTest` it throws a marker that becomes a value instead.
 */
export const navigate = (nav: Navigation): never => host().navigate(nav)

/** The content types a browser gives a form it posts. */
export const isFormType = (type: string | null): boolean =>
  type === "application/x-www-form-urlencoded" || type?.startsWith("multipart/form-data") === true

/**
 * True for a request Next treats as a possible server action: a POST with
 * Next's action header, or a urlencoded or multipart body. Next answers a
 * redirect from a route with 303 for these, so the browser follows it with a
 * GET instead of posting the form again. Mirrors `getIsPossibleServerAction`.
 */
const isFormPost = (request: Request): boolean => {
  if (request.method !== "POST") return false
  return request.headers.has("next-action") || isFormType(request.headers.get("content-type"))
}

/**
 * A redirect target a `Location` header can hold. A header takes only
 * printable ASCII, so anything else, such as `/users/Łukasz` or a stray
 * newline, is percent-encoded as a browser would encode it.
 */
const location = (url: string): string =>
  url.replace(LONE_SURROGATE, "\uFFFD").replace(/[^\x21-\x7e]+/g, encodeURI)

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** The HTTP response for a navigation inside a route handler. No Next.js flags needed. */
export const navigationResponse = (nav: Navigation, request: Request): Response => {
  switch (nav.kind) {
    case "redirect":
    case "permanentRedirect": {
      const status = isFormPost(request) ? 303 : nav.kind === "redirect" ? 307 : 308
      return new Response(null, { status, headers: { Location: location(nav.url ?? "/") } })
    }
    case "notFound":
      return new Response("Not Found", { status: 404 })
    case "forbidden":
      return new Response("Forbidden", { status: 403 })
    case "unauthorized":
      return new Response("Unauthorized", { status: 401 })
  }
}

const MAX_CAUSE_DEPTH = 8

/**
 * Rethrows a Next.js control-flow error, itself or inside the `cause` chain
 * of a wrapper error such as `tryPromise`'s. Covers redirects, notFound,
 * dynamic usage bailouts, prerender interrupts, and the bailout that
 * `dynamic = "error"` throws, which `unstable_rethrow` leaves out.
 *
 * Only `Error` instances count, at every step. Next throws nothing else, and
 * a plain object with a `digest`, such as parsed JSON an upstream service sent
 * back as a `cause`, must never become a redirect. `unstable_rethrow` walks
 * into such a `cause` itself, so each step asks it about that one value only.
 */
const rethrowNextError = (value: unknown): void => {
  let current: unknown = value
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    if (isNextError(current)) throw current
    current = current.cause
  }
}

const isNextError = (error: Error): boolean => {
  if ((error as { readonly code?: unknown }).code === "NEXT_STATIC_GEN_BAILOUT") return true
  try {
    rethrowNext(error)
  } catch (thrown) {
    return thrown === error
  }
  return false
}

/** Rethrows the first Next.js control-flow error found anywhere in the cause. */
export const rethrowNextErrors = (cause: Cause.Cause<unknown>): void => {
  for (const value of causeValues(cause)) rethrowNextError(value)
}

/**
 * True when nothing failed but the reading of a request body whose client is
 * gone: every fault is the error Node gives the reader then, itself or inside
 * the `cause` chain of a wrapper. The message counts too, since a database's
 * lost connection has the same code. Ask only about a body that broke off.
 */
export const isBrokenUpload = (cause: Cause.Cause<unknown>): boolean => {
  const values = causeValues(cause)
  return values.length > 0 && values.every((value) => {
    let current: unknown = value
    for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
      if (current.message === "aborted" && (current as { readonly code?: unknown }).code === "ECONNRESET") return true
      current = current.cause
    }
    return false
  })
}

/** True for a seam navigation or a Next.js control-flow error: how a request ends, never a fault. */
export const isControlFlow = (value: unknown): boolean => {
  if (isNavigation(value)) return true
  try {
    rethrowNextError(value)
  } catch {
    return true
  }
  return false
}

const describedMessage = (error: object): PropertyDescriptor | undefined => {
  for (let at: object | null = error; at !== null; at = Object.getPrototypeOf(at) as object | null) {
    const found = Object.getOwnPropertyDescriptor(at, "message")
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Lets Next.js write to an error's `message`, as `next dev` and a failed
 * `instrumentation.ts` do. A schema error, a `Config` error and a tagged error
 * with a `get message()` refuse that, so Next.js failed with a TypeError of its
 * own, and nobody saw the real error. The words stay the error's own until
 * something writes. An error that takes a write already is not touched. See SPEC D41.
 */
export const withWritableMessage = <E>(error: E): E => {
  if (typeof error !== "object" || error === null) return error
  const found = describedMessage(error)
  if (found === undefined || found.writable === true || found.set !== undefined) return error
  let written: { readonly message: unknown } | undefined
  try {
    Object.defineProperty(error, "message", {
      configurable: true,
      enumerable: false,
      get: () => written === undefined ? found.get === undefined ? found.value : found.get.call(error) : written.message,
      set: (message: unknown) => {
        written = { message }
      },
    })
  } catch {
    // Frozen. It goes out as it is.
  }
  return error
}

/** What goes to Next.js as it is: a message that takes a write, and in dev, the way `readable` prints it. */
export const forNext = (value: unknown, cause: Cause.Cause<unknown>): unknown => {
  withWritableMessage(value)
  if (value instanceof Error && inDev()) showIn(value, cause)
  return value
}

/** A value that is not an Error, in words: its tag, its message, or both. A Config error's message names the variable the app is missing. */
const inWords = (value: unknown): string => {
  try {
    if (typeof value !== "object" || value === null) return String(value)
    const tag = "_tag" in value ? String(value._tag) : undefined
    let message: unknown
    try {
      message = (value as { readonly message?: unknown }).message
    } catch {
      message = undefined
    }
    const words = typeof message === "string" && message !== "" ? message : undefined
    return tag === undefined ? words ?? String(value) : words === undefined ? tag : `${tag}: ${words}`
  } catch {
    return "a value that can't be read"
  }
}

/** The value to throw for an unhandled failure: the original Error when there is one. */
export const toThrowable = (cause: Cause.Cause<unknown>): unknown => {
  const value = Cause.squash(cause)
  if (value instanceof Error) return forNext(value, cause)
  return forNext(new Error(`Unhandled failure: ${inWords(value)}`, { cause: value }), cause)
}

/** Page, layout, `App.run` and `App.fn` mapping: navigate, rethrow Next errors, else throw. */
export const throwFailure = (cause: Cause.Cause<unknown>): never => {
  const nav = findNavigation(cause)
  if (nav) navigate(nav)
  rethrowNextErrors(cause)
  throw toThrowable(cause)
}

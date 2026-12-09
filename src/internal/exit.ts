/**
 * Turning a failed Exit into Next.js behavior. See SPEC D2 and D7.
 */
import { Cause, Context } from "effect"
// `#next/...` is mapped in package.json. Next's server bundles match the
// `react-server` condition and get the bare specifier, which Next aliases per
// layer. Node and vitest get the `.js` file, which plain ESM can resolve.
import * as NextNavigation from "#next/navigation"
import { isNavigation, type Navigation } from "../Nav.ts"
import { testNavigation, testRequests } from "./testStore.ts"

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
    error.message = `seam: the runtime for the key "${key}" has no ${String(error.key)}. ` +
      `If your types passed, another Seam.make call shares the key "${key}". ` +
      `Give each app its own key: Seam.make(layer, { key: "admin" }).`
    if (error.stack !== undefined) error.stack = error.stack.replace(before, error.message)
    Object.defineProperty(error, HINTED, { value: true })
  }
}

/** The first typed failure, ignoring defects and interruptions. */
export const firstFailure = (cause: Cause.Cause<unknown>): { readonly value: unknown } | undefined => {
  for (const reason of cause.reasons) {
    if (Cause.isFailReason(reason)) return { value: reason.error }
  }
  return undefined
}

export const findNavigation = (cause: Cause.Cause<unknown>): Navigation | undefined =>
  causeValues(cause).find(isNavigation)

/**
 * Performs a seam navigation through Next.js. Next throws, so this never
 * returns. Inside `SeamTest` it throws a marker that becomes a value instead.
 */
export const navigate = (nav: Navigation): never => {
  if (testRequests.getStore() !== undefined) throw testNavigation(nav)
  const type = nav.replace === undefined
    ? undefined
    : nav.replace
    ? NextNavigation.RedirectType.replace
    : NextNavigation.RedirectType.push
  switch (nav.kind) {
    case "redirect":
      return NextNavigation.redirect(nav.url ?? "/", type)
    case "permanentRedirect":
      return NextNavigation.permanentRedirect(nav.url ?? "/", type)
    case "notFound":
      return NextNavigation.notFound()
    case "forbidden":
      return NextNavigation.forbidden()
    case "unauthorized":
      return NextNavigation.unauthorized()
  }
}

/** The HTTP response for a navigation inside a route handler. No Next.js flags needed. */
export const navigationResponse = (nav: Navigation): Response => {
  switch (nav.kind) {
    case "redirect":
      return new Response(null, { status: 307, headers: { Location: nav.url ?? "/" } })
    case "permanentRedirect":
      return new Response(null, { status: 308, headers: { Location: nav.url ?? "/" } })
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
 * dynamic usage bailouts and postpones.
 */
const rethrowNextError = (value: unknown): void => {
  let current: unknown = value
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current != null; depth++) {
    NextNavigation.unstable_rethrow(current)
    current = typeof current === "object" && "cause" in current ? current.cause : undefined
  }
}

/** Rethrows the first Next.js control-flow error found anywhere in the cause. */
export const rethrowNextErrors = (cause: Cause.Cause<unknown>): void => {
  for (const value of causeValues(cause)) rethrowNextError(value)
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

/** The value to throw for an unhandled failure: the original Error when there is one. */
export const toThrowable = (cause: Cause.Cause<unknown>): unknown => {
  const value = Cause.squash(cause)
  if (value instanceof Error) return value
  const tag = typeof value === "object" && value !== null && "_tag" in value ? String(value._tag) : undefined
  return new Error(tag ? `Unhandled failure: ${tag}` : `Unhandled failure: ${String(value)}`, { cause: value })
}

/** Page, layout, `App.run` and `App.fn` mapping: navigate, rethrow Next errors, else throw. */
export const throwFailure = (cause: Cause.Cause<unknown>): never => {
  const nav = findNavigation(cause)
  if (nav) navigate(nav)
  rethrowNextErrors(cause)
  throw toThrowable(cause)
}

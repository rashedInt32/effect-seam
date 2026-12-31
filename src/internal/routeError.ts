/**
 * `errorResponse`: what a failed route answers when the app has a say, and what
 * is still told about the failure. See SPEC D36.
 */
import { Cause } from "effect"
import type { ErrorResponse, RouteError } from "../App.ts"
import { causeValues, findNavigation, isControlFlow } from "./exit.ts"
import { unsendableResponse } from "./heldBody.ts"
import { isQuiet } from "./observe.ts"

/** A `RouteError` before the request is known. */
export type Failed = Omit<RouteError, "request">

/** What came of asking `errorResponse`. */
export type Asked =
  | { readonly _tag: "Answered"; readonly response: Response }
  /** It left the answer to seam. */
  | { readonly _tag: "Passed" }
  /** It threw one of Next.js's own errors, such as `redirect()` or a prerender bailout, which is Next's to handle. */
  | { readonly _tag: "Next"; readonly thrown: Cause.Cause<never> }
  /** It threw anything else, or gave no Response that can be sent. */
  | { readonly _tag: "Broken"; readonly thrown: Cause.Cause<never> }

const NAVIGATED = { notFound: 404, forbidden: 403, unauthorized: 401 } as const

/**
 * Why a route's program failed. `undefined` when that is not the app's to
 * answer: a redirect, Next.js control flow, or an interruption from outside,
 * which `mayInterrupt` says is possible. A defect wins over a typed failure
 * beside it, since the defect is what is reported.
 */
export const routeErrorOf = (cause: Cause.Cause<unknown>, mayInterrupt: boolean): Failed | undefined => {
  const nav = findNavigation(cause)
  if (nav !== undefined) {
    return nav.kind === "redirect" || nav.kind === "permanentRedirect"
      ? undefined
      : { reason: nav.kind, status: NAVIGATED[nav.kind], issues: [], error: undefined }
  }
  if (causeValues(cause).some(isControlFlow)) return undefined
  const died = cause.reasons.find(Cause.isDieReason)
  if (died !== undefined) return defect(died.defect)
  const failed = cause.reasons.find(Cause.isFailReason)
  if (failed !== undefined) return { reason: "failure", status: 500, issues: [], error: failed.error }
  return mayInterrupt ? undefined : defect(Cause.squash(cause))
}

export const defect = (error: unknown): Failed => ({ reason: "defect", status: 500, issues: [], error })

/** Asks the route's own function, then the app's. Never throws. `undefined` when there is none to ask. */
export const makeAsk = (own: ErrorResponse | undefined, app: ErrorResponse | undefined) =>
  own === undefined && app === undefined ? undefined : (failed: Failed, request: Request): Asked => {
    try {
      const error: RouteError = { ...failed, request }
      const response = own?.(error) ?? app?.(error) ?? undefined
      if (response === undefined) return { _tag: "Passed" }
      const unsendable = unsendableResponse(response, "errorResponse")
      if (unsendable !== undefined) throw new Error(unsendable)
      return { _tag: "Answered", response }
    } catch (error) {
      const thrown = Cause.die(error)
      return { _tag: isQuiet(thrown) ? "Next" : "Broken", thrown }
    }
  }

/** The part of a cause that is a fault whatever the app answers: a defect, or an interruption that `failed` calls one. */
const faultIn = (cause: Cause.Cause<unknown>, failed: Failed): Cause.Cause<unknown> | undefined => {
  // As a defect, since an interruption beside another reason reads as a client that left.
  if (Cause.hasInterruptsOnly(cause)) return failed.reason === "defect" ? Cause.die(Cause.squash(cause)) : undefined
  return cause.reasons.some(Cause.isDieReason) && !isQuiet(cause) ? cause : undefined
}

/**
 * The cause a failed handler still ends with once the app was asked, which is
 * what is logged and reported. `undefined` when nothing is: a typed failure or
 * a `Nav` value that the app answered under 500.
 */
export const toldAfter = (cause: Cause.Cause<unknown>, failed: Failed, asked: Asked): Cause.Cause<unknown> | undefined => {
  const fault = faultIn(cause, failed)
  switch (asked._tag) {
    case "Passed":
      return cause
    case "Answered":
      return fault === undefined && asked.response.status < 500 ? undefined : cause
    case "Next":
      return fault === undefined ? asked.thrown : Cause.combine(fault, asked.thrown)
    case "Broken": {
      const told = fault ?? (failed.reason === "failure" ? cause : undefined)
      return told === undefined ? asked.thrown : Cause.combine(told, asked.thrown)
    }
  }
}

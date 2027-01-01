/**
 * `App.action`: the input among React's call shapes, decoded, and the result
 * or a declared error as a value the browser can receive. See SPEC D3.
 */
import { Cause, Effect, Exit, Schema } from "effect"
import * as ActionResult from "../ActionResult.ts"
import type { ActionOptions, Handler } from "../App.ts"
import { RequestContext } from "../Request.ts"
import { type Guards, runExit, split, toEffect } from "./call.ts"
import * as Decode from "./decode.ts"
import { isControlFlow, isFormType, throwFailure } from "./exit.ts"
import { formValues } from "./formValues.ts"
import { observe, parentFrom, whenTracing } from "./observe.ts"
import * as Runtime from "./runtime.ts"
import { findUnsendable, openFieldWarning, unsendableMessage } from "./sendable.ts"
import { snapshot } from "./snapshot.ts"
import { help } from "./help.ts"

/** What `useActionState` passes before the form: nothing yet, or the last result. */
const isActionState = (u: unknown): boolean =>
  u === null || u === undefined ||
  (typeof u === "object" && "_tag" in u && (u._tag === "Idle" || u._tag === "Success" || u._tag === "Failure"))

/**
 * The input among an action's arguments: the form when the last one is a form,
 * else the first. React passes the form last, after the state of a
 * `useActionState` call. Arguments bound with `.bind` come before both, and
 * are dropped, so in dev that is said.
 */
const pickInput = (args: ReadonlyArray<unknown>): unknown => {
  const last = args.at(-1)
  const isForm = Decode.isFormData(last)
  if (args.length > 1 && Runtime.currentMode() === "development") {
    if (!isForm) {
      console.warn(
        help(
          `seam: an action got ${args.length} arguments and no FormData, and reads only the first. ` +
            "Arguments bound with .bind are not supported. Pass one object with every value instead.",
          "bound-argument",
        ),
      )
    } else if (args.length > 2 || !isActionState(args[0])) {
      console.warn(
        help(
          "seam: an action got an argument before its FormData that is not an action state, and dropped it. " +
            "Arguments bound with .bind are not supported. Send the value as a hidden field instead.",
          "bound-argument",
        ),
      )
    }
  }
  return isForm ? last : args[0]
}

/**
 * A plain `<form action={action}>` post ignores the result, so in dev, say so
 * when that result is a Failure the user would never see.
 */
const dropped = <F extends ActionResult.ActionResult<unknown, unknown>>(args: ReadonlyArray<unknown>, result: F): F => {
  if (args.length === 1 && Decode.isFormData(args[0]) && Runtime.currentMode() === "development" && result._tag === "Failure") {
    const tag = (result.error as { readonly _tag?: unknown } | null)?._tag
    console.warn(
      help(
        `seam: a plain <form action> dropped a Failure (${String(tag)}). The browser never sees it. Use useActionForm to show it.`,
        "dropped-failure",
      ),
    )
  }
  return result
}

/** The request's headers. An action called outside a request, as in a unit test, has none. */
const requestHeaders = Effect.flatMap(RequestContext, (request) => request.headers).pipe(
  Effect.catchCause(() => Effect.succeed(undefined)),
)

/**
 * Puts what was typed on the failure of a form that was posted without
 * JavaScript. Next's client marks its own calls with a header, and there the
 * form still holds its text. It runs after the call was observed, so the text is
 * in no span, log line or report. If it breaks, the form comes back empty.
 */
const withValues = (
  failure: ActionResult.Failure<unknown>,
  pick: ReturnType<typeof formValues>,
  form: FormData,
): Effect.Effect<ActionResult.Failure<unknown>, never, RequestContext> =>
  Effect.map(requestHeaders, (headers) => {
    if (headers === undefined || headers.has("next-action") || !isFormType(headers.get("content-type"))) return failure
    const { tooBig, values } = pick(form)
    if (tooBig.length > 0 && Runtime.currentMode() === "development") {
      console.warn(
        help(
          `seam: a form posted without JavaScript failed, and these fields come back empty: ${tooBig.join(", ")}. ` +
            "At most 256 KB goes back, since the browser sends it again with the next submit. Give long text a limit in the schema.",
          "values-too-big",
        ),
      )
    }
    return { ...failure, values }
  }).pipe(Effect.catchCause(() => Effect.succeed(failure)))

/**
 * The declared fields of a failure, read by key. A spread would miss
 * `message` and `cause`, which Error keeps non-enumerable.
 */
const pickFields = (value: unknown, fields: Schema.Struct.Fields): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  if (typeof value !== "object" || value === null) return out
  for (const name of Object.keys(fields)) {
    if (name in value) out[name] = (value as Record<string, unknown>)[name]
  }
  return out
}

/** Builds `App.action` for one app key and its guards. The types are in `App.ts`. */
export const makeAction = (key: string, guards: Guards, messages?: Decode.Messages) => (
  optionsOrHandler: ActionOptions | Handler<any, unknown, unknown, unknown>,
  maybeHandler?: Handler<any, unknown, unknown, unknown>,
) => {
  const [options, handler] = split<ActionOptions, Handler<any, unknown, unknown, unknown>>(optionsOrHandler, maybeHandler)
  // Built once per action, like the decoders.
  const declared = (options.errors ?? []).map((schema) => {
    const struct = Schema.Struct(schema.fields)
    return {
      fields: schema.fields,
      is: Schema.is(struct),
      encode: Schema.encodeUnknownEffect(struct) as (value: unknown) => Effect.Effect<unknown, Schema.SchemaError>,
    }
  })
  const encodeOutput = options.output === undefined ? undefined : Schema.encodeUnknownEffect(options.output)
  if (Runtime.currentMode() === "development") {
    for (const { fields } of declared) {
      const warning = openFieldWarning(fields)
      if (warning !== undefined) console.warn(warning)
    }
  }
  /**
   * Bad input and declared errors become a Failure value inside the observed
   * program, so they end the span cleanly and are never reported. Anything
   * else, a defect beside them included, stays a failure. So does a declared
   * error that fails to encode, which is then reported like any fault.
   */
  const toResult = (cause: Cause.Cause<unknown>): Effect.Effect<ActionResult.Failure<unknown>, unknown> => {
    const issues = Decode.issuesIn(cause)
    if (issues !== undefined) return Effect.succeed(ActionResult.failure({ _tag: "InvalidInput", issues }))
    const reasons = cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
    const only = reasons.length === 1 ? reasons[0]! : undefined
    if (only === undefined || !Cause.isFailReason(only) || isControlFlow(only.error)) return Effect.failCause(cause)
    const error = only.error
    const match = declared.find(({ fields, is }) => is(pickFields(error, fields)))
    if (match === undefined) return Effect.failCause(cause)
    return match.encode(pickFields(error, match.fields)).pipe(
      Effect.map(ActionResult.failure),
      Effect.mapError((issue) =>
        new Error(
          help(
            `seam: the declared error ${String((error as { _tag?: unknown })._tag)} failed to encode, so the browser can't get it. ` +
              "A field holds a value its schema refuses. The cause below names it.",
            "error-not-encoded",
          ),
          { cause: issue },
        )
      ),
      Effect.orDie,
    )
  }
  const decodeInput = options.input === undefined ? undefined : Decode.inputDecoder(options.input, messages)
  const pickValues = options.input === undefined ? undefined : formValues(options.input.ast)
  return async (...args: ReadonlyArray<unknown>): Promise<ActionResult.ActionResult<unknown, unknown>> => {
    const snap = snapshot()
    const raw = pickInput(args)
    const body = Effect.gen(function*() {
      const input = decodeInput === undefined ? undefined : yield* decodeInput(raw)
      const value = yield* toEffect(handler, input)
      if (encodeOutput !== undefined) return yield* Effect.orDie(encodeOutput(value))
      if (Runtime.currentMode() === "development") {
        const found = findUnsendable(value)
        if (found !== undefined) return yield* Effect.die(new Error(unsendableMessage(found)))
      }
      return value
    })
    // The caller's trace matters only to a tracer backend, so the header is read only then.
    const program = whenTracing((tracing) =>
      Effect.gen(function*() {
        const traceparent = tracing
          ? (yield* requestHeaders)?.get("traceparent") ?? null
          : null
        // Guards run before the input decodes, so an anonymous caller never sees InvalidInput.
        const result = Effect.catchCause(Effect.map(guards(body), ActionResult.success), toResult)
        const answer = yield* observe("action", { key, span: () => ({ name: "seam.action", parent: parentFrom(traceparent) }) })(result)
        // A plain form action drops its result, so only a form with a state can show its text again.
        return answer._tag === "Failure" && pickValues !== undefined && args.length > 1 && Decode.isFormData(raw)
          ? yield* withValues(answer, pickValues, raw)
          : answer
      })
    )
    const exit = await runExit(key, snap, program, "action")
    return Exit.isSuccess(exit) ? dropped(args, exit.value) : throwFailure(exit.cause)
  }
}

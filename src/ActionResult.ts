/**
 * What a seam server action returns, plus helpers for client components.
 *
 * This module is client-safe: it imports nothing from Next.js or Node.js.
 * Import it from `effect-seam/client` in client components.
 *
 * @since 0.1.0
 */

import { keyOfPath } from "./internal/fieldName.ts"

/**
 * The action succeeded with `value`.
 *
 * @since 0.1.0
 */
export interface Success<A> {
  readonly _tag: "Success"
  readonly value: A
}

/**
 * The text of a form's fields, by name, spelled as the keys of `fieldErrors`. A
 * name sent more than once holds a list. `null` is a field that was sent and
 * whose text stays on the server, such as a password.
 *
 * @since 0.8.0
 */
export type FormValues = Readonly<Record<string, string | ReadonlyArray<string> | null>>

/**
 * The action failed with a declared error or `InvalidInput`. The error is the
 * encoded, plain-object form of the error.
 *
 * @since 0.1.0
 */
export interface Failure<E> {
  readonly _tag: "Failure"
  readonly error: E
  /**
   * What was typed, only when the form was posted without JavaScript, so that
   * `useActionForm` can fill it in again. Never a file, a field the schema does
   * not declare, a redacted one, or one named like a secret.
   *
   * @since 0.8.0
   */
  readonly values?: FormValues | undefined
}

/**
 * The state before the first submit. Use `initial` with `useActionState`.
 *
 * @since 0.1.0
 */
export interface Idle {
  readonly _tag: "Idle"
}

/**
 * The result of one action call.
 *
 * @since 0.1.0
 */
export type ActionResult<A, E> = Success<A> | Failure<E>

/**
 * The state `useActionState` holds: a result, or `Idle` before the first submit.
 *
 * @since 0.1.0
 */
export type ActionState<A, E> = ActionResult<A, E> | Idle

/**
 * One input problem. `path` points at the field, for example `["address", "zip"]`.
 *
 * @since 0.1.0
 */
export interface Issue {
  readonly path: ReadonlyArray<string | number>
  readonly message: string
}

declare const FieldsTypeId: unique symbol

/**
 * The failure an action returns when its input does not match its schema.
 * `Field` names the input's top-level fields, so `fieldErrors` can type its
 * keys. It is a type only: nothing carries it at run time.
 *
 * @since 0.1.0
 */
export interface InvalidInput<Field extends string = string> {
  readonly _tag: "InvalidInput"
  readonly issues: ReadonlyArray<Issue>
  readonly [FieldsTypeId]?: Field
}

/**
 * The keys of `fieldErrors`: each field, nested paths under it such as
 * `address[zip]`, and `""` for form-level problems.
 *
 * @since 0.2.0
 */
export type FieldErrors<Field extends string = string> = {
  readonly [K in "" | Field | `${Field}[${string}]`]?: ReadonlyArray<string>
}

type FieldsOf<E> = unknown extends E ? string : E extends InvalidInput<infer Field> ? Field : never

/**
 * What a data call to an action resolves to: `Success` or `Failure`.
 *
 * @example
 * type CreateJobResult = ActionResult.ResultOf<typeof createJob>
 *
 * @since 0.2.0
 */
export type ResultOf<F> = F extends UseActionStateShape<infer A, infer E> ? ActionResult<A, E> : never

/**
 * The state `useActionState` holds for an action: its result, or `Idle`
 * before the first submit.
 *
 * @example
 * const [state, formAction] = useActionState<ActionResult.StateOf<typeof createJob>, FormData>(
 *   createJob,
 *   ActionResult.initial,
 * )
 *
 * @since 0.2.0
 */
export type StateOf<F> = F extends UseActionStateShape<infer A, infer E> ? ActionState<A, E> : never

/** The last call signature of a seam action, which is where inference reads overloads. */
type UseActionStateShape<A, E> = (state: never, formData: FormData) => Promise<ActionState<A, E>>

/**
 * The value to pass as the initial state of `useActionState`.
 *
 * @since 0.1.0
 */
export const initial: Idle = { _tag: "Idle" }

/**
 * A success result. Useful as a fixture in component tests.
 *
 * @since 0.2.0
 */
export const success = <A>(value: A): Success<A> => ({ _tag: "Success", value })

/**
 * A failure result. Useful as a fixture in component tests.
 *
 * @since 0.2.0
 */
export const failure = <E>(error: E): Failure<E> => ({ _tag: "Failure", error })

/**
 * @since 0.1.0
 */
export const isSuccess = <A, E>(state: ActionState<A, E> | null | undefined): state is Success<A> =>
  state?._tag === "Success"

/**
 * @since 0.1.0
 */
export const isFailure = <A, E>(state: ActionState<A, E> | null | undefined): state is Failure<E> =>
  state?._tag === "Failure"

/**
 * @since 0.1.0
 */
export const isIdle = <A, E>(state: ActionState<A, E> | null | undefined): state is Idle =>
  state == null || state._tag === "Idle"

/**
 * Checks whether a failure is `InvalidInput`.
 *
 * @since 0.1.0
 */
export const isInvalidInput = (error: unknown): error is InvalidInput =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === "InvalidInput" &&
  "issues" in error && Array.isArray(error.issues)

/** The messages already read from a state. A UI library that compares errors by identity would else see new ones on each render. */
const read = new WeakMap<object, object>()

/**
 * Input problems keyed by form field name, the way `FormData` names nested
 * fields: `email`, `address[zip]`, `tags[0]`. Form-level problems use the key
 * `""`. Empty when the state is not an `InvalidInput` failure. The object has
 * no prototype, so a field named `constructor` or `__proto__` is just a key.
 * One state always gives the same object.
 *
 * @example
 * const errors = ActionResult.fieldErrors(state)
 * errors["email"] // ["Expected a string matching ..."]
 * errors["address[zip]"]
 *
 * @since 0.1.0
 */
export const fieldErrors = <A, E>(
  state: ActionState<A, E> | null | undefined,
): FieldErrors<FieldsOf<E>> => {
  const before = isFailure(state) ? read.get(state) : undefined
  if (before !== undefined) return before as FieldErrors<FieldsOf<E>>
  const out: Record<string, Array<string>> = Object.create(null)
  if (!isFailure(state) || !isInvalidInput(state.error)) return out
  read.set(state, out)
  for (const issue of state.error.issues) {
    const key = keyOfPath(issue.path)
    const list = out[key] ?? []
    list.push(issue.message)
    out[key] = list
  }
  return out as FieldErrors<FieldsOf<E>>
}

/**
 * Folds a state into one value.
 *
 * @since 0.1.0
 */
export const match = <A, E, B>(
  state: ActionState<A, E> | null | undefined,
  cases: {
    readonly onIdle: () => B
    readonly onSuccess: (value: A) => B
    readonly onFailure: (error: E) => B
  },
): B => {
  if (isSuccess(state)) return cases.onSuccess(state.value)
  if (isFailure(state)) return cases.onFailure(state.error)
  return cases.onIdle()
}

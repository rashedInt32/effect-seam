"use client"
/**
 * The hook for a form that posts to a seam action. See SPEC D46 and D47.
 *
 * React resets a form once its action returns, also when it returns a failure,
 * and UI libraries each answer a reset in their own way: some fields go back to
 * the value they first had, some show one choice and send another. So this hook
 * runs the action itself, where React resets nothing, and never calls `reset()`.
 */
import { type RefObject, startTransition, type SyntheticEvent, useActionState, useEffect, useRef, useState } from "react"
import * as ActionResult from "./ActionResult.ts"

/** The last call signature of a seam action, which is where inference reads overloads. */
type FormAction<A, E> = (state: never, formData: FormData) => Promise<ActionResult.ActionState<A, E>>

type FieldsOf<E> = unknown extends E ? string : E extends ActionResult.InvalidInput<infer Field> ? Field : never

/**
 * A field of the action's input, or a path under one, such as `address[zip]`.
 *
 * @since 0.8.0
 */
export type FieldName<E> = FieldsOf<E> | `${FieldsOf<E>}[${string}]`

/**
 * What `useActionForm` returns.
 *
 * @since 0.8.0
 */
export interface ActionForm<A, E> {
  /**
   * Another one after each success. On the `<form>` it makes the fields start
   * over. Leave it out of a form that edits something, to keep the text.
   */
  readonly key: string
  /** For the `<form>`. It works before JavaScript loads, and without it. */
  readonly props: {
    readonly ref: RefObject<HTMLFormElement | null>
    readonly action: (formData: FormData) => void
    readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void
  }
  /**
   * Props for a field that holds text or one choice: an input, a textarea, a
   * select, a radio group. With a list as its default, a select of many.
   */
  readonly field: {
    <Name extends FieldName<E>>(name: Name, defaultValue?: string | number): FieldProps<Name, string>
    <Name extends FieldName<E>>(name: Name, defaultValue: ReadonlyArray<string>): FieldProps<Name, Array<string>>
  }
  /** Props for a box that is on or off: a checkbox, a switch, one of a group of either, or a plain radio. */
  readonly checkbox: <Name extends FieldName<E>>(name: Name, options?: CheckboxOptions) => CheckboxProps<Name>
  /** The field's first message. `""` is the whole form. */
  readonly error: (name: FieldName<E> | "") => string | undefined
  /** Every message by field name, for a library that takes them so, such as Base UI's `<Form errors>`. */
  readonly errors: Record<string, Array<string>>
  /** The action's last result, or `Idle`. Read it with the helpers of `ActionResult`. */
  readonly state: ActionResult.ActionState<A, E>
  /** Whether the action is running. */
  readonly pending: boolean
}

/**
 * @since 0.8.0
 */
export interface FieldProps<Name extends string, Value> {
  readonly name: Name
  readonly defaultValue?: Value
  readonly "aria-invalid"?: true
}

/**
 * @since 0.8.0
 */
export interface CheckboxOptions {
  /** What the box sends when it is on. Needed to tell the boxes of a group apart. The browser's default is `on`. */
  readonly value?: string
  /** Whether it starts on. */
  readonly checked?: boolean
}

/**
 * @since 0.8.0
 */
export interface CheckboxProps<Name extends string> {
  readonly name: Name
  readonly value?: string
  readonly defaultChecked: boolean
  readonly "aria-invalid"?: true
}

const listOf = (value: string | ReadonlyArray<string> | null | undefined): ReadonlyArray<string> =>
  value == null ? [] : typeof value === "string" ? [value] : value

const CAN_FOCUS = "button, select, textarea, [tabindex=\"0\"], input:not([type=\"hidden\"], [aria-hidden=\"true\"])"

/** Moves the focus to the first wrong field. A library may mark a group, which takes no focus itself. */
const focusWrong = (form: HTMLFormElement): boolean => {
  const wrong = "[aria-invalid=\"true\"]"
  // A field can belong to a form and sit outside it, by its `form` attribute.
  const outside = Array.from(form.elements).filter((element) => element.matches(wrong) && !form.contains(element))
  for (const field of [...form.querySelectorAll(wrong), ...outside] as Array<HTMLElement>) {
    for (const element of [field, ...field.querySelectorAll<HTMLElement>(CAN_FOCUS)]) {
      element.focus()
      if (form.ownerDocument.activeElement === element) return true
    }
  }
  return false
}

/**
 * Makes what the server filled in the person's own, as if typed here. Until a
 * field is touched, React replaces its text whenever its default changes.
 */
const adopt = (form: HTMLFormElement): void => {
  for (const control of form.elements) {
    if (!control.matches("textarea, input:not([type=\"hidden\"], [type=\"file\"])")) continue
    const input = control as HTMLInputElement
    if (input.type === "checkbox" || input.type === "radio") input.checked = input.checked
    else input.value = input.value
  }
}

/** A control, and how to find the one that took its place when the form started over: what it looks like, and which of those that do. */
interface Spot {
  readonly control: HTMLElement
  readonly look: string
  readonly nth: number
}

const lookOf = (control: Element): string => {
  const { name, tagName, type, value } = control as HTMLInputElement
  const fixed = tagName === "BUTTON" || type === "submit" || type === "checkbox" || type === "radio"
  return JSON.stringify([tagName, type, name, fixed ? value : "", tagName === "BUTTON" ? control.textContent : ""])
}

const spotOf = (form: HTMLFormElement, control: unknown): Spot | undefined => {
  const controls = Array.from(form.elements)
  const at = controls.indexOf(control as Element)
  if (at === -1) return undefined
  const look = lookOf(controls[at]!)
  return { control: control as HTMLElement, look, nth: controls.slice(0, at).filter((other) => lookOf(other) === look).length }
}

/** The control a spot names now. None is better than another button, which the next key would press. */
const findSpot = (form: HTMLFormElement, { control, look, nth }: Spot): HTMLElement | undefined =>
  control.isConnected ? control : Array.from(form.elements).filter((other) => lookOf(other) === look)[nth] as HTMLElement | undefined

/** Follows the focus from a submit on, since the form may start over under it. */
const followFocus = (form: HTMLFormElement, spot: { current: Spot | undefined }): void => {
  form.addEventListener("focusin", ({ target }) => {
    spot.current = spotOf(form, target)
  })
  form.addEventListener("focusout", ({ target }) => {
    // A window that goes to the background keeps its focus, and a control that is disabled did not choose to lose it.
    if (form.ownerDocument.activeElement === target || (target as Element).matches(":disabled")) return
    const before = spot.current
    // A browser says the same when the form is taken out of the page, and a moment later that shows.
    queueMicrotask(() => {
      if (form.isConnected && spot.current === before) spot.current = undefined
    })
  })
}

/**
 * Wires a form to a seam action, for plain HTML and for any UI library: it
 * gives plain props and knows none of them.
 *
 * - After a failure every field keeps what it holds, a password and a chosen
 *   file too, and the focus goes to the first wrong one.
 * - After a success the form starts over, if it has `key={form.key}`.
 * - Without JavaScript the form still posts, and comes back filled in.
 * - A field name the input schema doesn't have is a compile error.
 *
 * @example
 * const form = useActionForm(signUp)
 * return (
 *   <form key={form.key} {...form.props}>
 *     <input type="email" {...form.field("email")} />
 *     <p>{form.error("email")}</p>
 *     <button disabled={form.pending}>Sign up</button>
 *   </form>
 * )
 *
 * @since 0.8.0
 */
export const useActionForm = <A, E>(action: FormAction<A, E>): ActionForm<A, E> => {
  type State = ActionResult.ActionState<A, E>
  const [state, run, pending] = useActionState<State, FormData>(action as (state: State, formData: FormData) => Promise<State>, ActionResult.initial)
  // The values come with the page, so they outlive later failures. Else a field nobody touched would lose its text.
  const [seen, setSeen] = useState(() => ({ state, values: ActionResult.isFailure(state) ? state.values : undefined, successes: 0 }))
  if (seen.state !== state) {
    setSeen(ActionResult.isSuccess(state) ? { state, values: undefined, successes: seen.successes + 1 } : { ...seen, state })
  }
  const { successes, values } = seen
  const element = useRef<HTMLFormElement>(null)
  /** The form whose focus is followed, where the focus is, and where it was at the last submit. */
  const followed = useRef<HTMLFormElement>(null)
  const spot = useRef<Spot>(undefined)
  const submittedAt = useRef<Element>(null)
  const answered = useRef(state)
  const hidden = useRef(false)

  useEffect(() => {
    if (values !== undefined && element.current !== null) adopt(element.current)
    return () => {
      hidden.current = true
    }
  }, [])

  useEffect(() => {
    // Next.js keeps a page that is left, and runs its effects again when it shows it. An answer that came meanwhile is old by then.
    const wasHidden = hidden.current
    hidden.current = false
    if (answered.current === state) return
    answered.current = state
    const form = element.current
    if (wasHidden || form === null) return
    const { activeElement, body } = form.ownerDocument
    const lost = activeElement === null || activeElement === body
    // The person went on to something else, in the form or out of it.
    if (!lost && activeElement !== submittedAt.current) return
    if (ActionResult.isFailure(state) && focusWrong(form)) return
    // The focus is lost when its button was disabled meanwhile, or when the form started over.
    if (lost && spot.current !== undefined) findSpot(form, spot.current)?.focus({ preventScroll: true })
  }, [state])

  const errors = ActionResult.fieldErrors(state) as unknown as Record<string, Array<string>>
  const error = (name: string): string | undefined => errors[name]?.[0]
  const wrong = (name: string) => error(name) === undefined ? {} : { "aria-invalid": true } as const

  const field = <Name extends string>(name: Name, defaultValue?: string | number | ReadonlyArray<string>) => {
    const sent = values?.[name]
    const value = typeof defaultValue === "object"
      // With nothing chosen, a list sends nothing. `null` is a field whose text stayed on the server.
      ? [...(values === undefined || sent === null ? defaultValue : listOf(sent))]
      : listOf(sent)[0] ?? (defaultValue === undefined ? undefined : String(defaultValue))
    return { name, ...(value === undefined ? {} : { defaultValue: value }), ...wrong(name) }
  }

  return {
    key: String(successes),
    props: {
      ref: element,
      action: run,
      onSubmit: (event) => {
        const form = event.currentTarget
        const submitter = (event.nativeEvent as SubmitEvent).submitter ?? null
        // React also brings the submit of a form in a dialog, which sits elsewhere in the page. A button with an action of its own is that action's.
        if (event.target !== form || event.defaultPrevented || submitter?.hasAttribute("formaction") === true) return
        event.preventDefault()
        if (followed.current !== form) {
          followed.current = form
          followFocus(form, spot)
        }
        submittedAt.current = form.ownerDocument.activeElement
        spot.current = spotOf(form, submittedAt.current)
        const data = new FormData(form, submitter)
        startTransition(() => run(data))
      },
    },
    field: field as ActionForm<A, E>["field"],
    checkbox: (name, options) => {
      const { checked = false, value } = options ?? {}
      const sent = values === undefined || values[name] === null ? undefined : listOf(values[name])
      const defaultChecked = sent === undefined ? checked : value === undefined ? sent.length > 0 : sent.includes(value)
      return { name, ...(value === undefined ? {} : { value }), defaultChecked, ...wrong(name) }
    },
    error,
    errors,
    state,
    pending,
  }
}

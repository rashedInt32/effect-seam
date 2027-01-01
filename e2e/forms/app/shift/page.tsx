"use client"

// The answer brings a button above the others, so each one's place moves.
import { useActionForm } from "effect-seam/client"
import { save } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(save)
  return (
    <form key={form.key} {...form.props}>
      {form.state._tag !== "Idle" && <button id="dismiss" type="button">Dismiss</button>}
      <input id="title" {...form.field("title", "Old title")} />
      <input type="hidden" {...form.field("body", "Old body")} />
      <button id="delete" type="button">Delete draft</button>
      <button id="go" disabled={form.pending}>{form.pending ? "Saving" : "Save"}</button>
      <Result state={form.state} whole={form.error("")} />
    </form>
  )
}

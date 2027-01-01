"use client"

// The whole form is disabled while it runs, button and all.
import { useActionForm } from "effect-seam/client"
import { save } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(save)
  return (
    <form key={form.key} {...form.props}>
      <fieldset disabled={form.pending}>
        <input id="title" {...form.field("title", "Old title")} />
        <input type="hidden" {...form.field("body", "Old body")} />
        <button id="go">Save</button>
      </fieldset>
      <Result state={form.state} whole={form.error("")} />
    </form>
  )
}

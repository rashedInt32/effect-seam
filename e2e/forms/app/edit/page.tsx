"use client"

// A form that edits something has no key, so it keeps its text after a success.
import { useActionForm } from "effect-seam/client"
import Link from "next/link"
import { save } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(save)
  return (
    <>
      <Link id="away" href="/native">Away</Link>
      <input id="search" />
      {/* It belongs to the form, by the form's id. */}
      <input id="out" form="edit" {...form.field("out", "Old out")} />
      <form id="edit" {...form.props}>
        <input id="title" {...form.field("title", "Old title")} />
        <input id="body" {...form.field("body", "Old body")} />
        <button id="go" disabled={form.pending}>Save</button>
        <Result state={form.state} whole={form.error("")} />
      </form>
    </>
  )
}

"use client"

// A dialog's content sits at the end of the page, but React brings its events to the form around it.
import { useActionForm } from "effect-seam/client"
import { Dialog } from "radix-ui"
import { useState } from "react"
import { addNote, countNotes, save } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(save)
  const [notes, setNotes] = useState("")
  return (
    <form key={form.key} {...form.props}>
      <input id="title" {...form.field("title", "Old title")} />
      <input id="body" {...form.field("body", "Old body")} />
      <Dialog.Root>
        <Dialog.Trigger id="open">Add a note</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined}>
            <Dialog.Title>A note</Dialog.Title>
            <form action={addNote}>
              <button id="add">Add</button>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <button
        id="count"
        type="button"
        onClick={async () => {
          const result = await countNotes()
          setNotes(result._tag === "Success" ? String(result.value) : "failed")
        }}
      >
        Count
      </button>
      <output id="notes">{notes}</output>
      <button id="go" disabled={form.pending}>Save</button>
      <Result state={form.state} whole={form.error("")} />
    </form>
  )
}

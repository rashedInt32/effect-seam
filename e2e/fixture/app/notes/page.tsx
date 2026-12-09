// Written by a fresh agent from skills/seam alone (SPEC criterion 22). Kept as written.
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Notes } from "@/lib/notes"
import { addNote } from "./actions"

export const dynamic = "force-dynamic"

export default App.page(Effect.gen(function*() {
  const notes = yield* Notes
  const all = yield* notes.list
  return (
    <main>
      <h1>Notes</h1>
      <ul>
        {all.map((note) => <li key={note.id} className="note">{note.text}</li>)}
      </ul>
      <form action={addNote}>
        <input name="text" required maxLength={80} />
        <button type="submit">Add</button>
      </form>
    </main>
  )
}))

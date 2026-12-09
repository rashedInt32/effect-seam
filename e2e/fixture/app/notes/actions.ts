"use server"

// Written by a fresh agent from skills/seam alone (SPEC criterion 22). Kept as written.

import { Nav } from "@rashed.parvez/seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { DuplicateNote, NewNote, Notes } from "@/lib/notes"

export const addNote = App.action(
  { input: NewNote, errors: [DuplicateNote] },
  Effect.fn("addNote")(function*({ text }) {
    const notes = yield* Notes
    yield* notes.add(text)
    return yield* Nav.redirect("/notes")
  }),
)

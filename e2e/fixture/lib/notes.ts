// Written by a fresh agent from skills/seam alone (SPEC criterion 22). Kept as written.
import { Context, Effect, Layer, Ref, Schema } from "effect"

export const NoteText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80))

export const NewNote = Schema.Struct({ text: NoteText })

export interface Note {
  readonly id: number
  readonly text: string
}

export class DuplicateNote extends Schema.TaggedError<DuplicateNote>()("DuplicateNote", {
  text: Schema.String,
}) {}

export interface NotesService {
  readonly list: Effect.Effect<ReadonlyArray<Note>>
  readonly add: (text: string) => Effect.Effect<Note, DuplicateNote>
}

export class Notes extends Context.Service<Notes, NotesService>()("@fixture/Notes") {}

export const NotesLive = Layer.effect(
  Notes,
  Effect.gen(function*() {
    const state = yield* Ref.make<ReadonlyArray<Note>>([])
    const list = Ref.get(state)
    const add = Effect.fn("Notes.add")(function*(text: string) {
      return yield* Ref.modify(state, (notes) => {
        if (notes.some((note) => note.text === text)) return [undefined, notes] as const
        const note: Note = { id: notes.length + 1, text }
        return [note, [...notes, note]] as const
      }).pipe(
        Effect.flatMap((note) => (note === undefined ? Effect.fail(new DuplicateNote({ text })) : Effect.succeed(note))),
      )
    })
    return Notes.of({ list, add })
  }),
)

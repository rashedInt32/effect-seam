// Written by a fresh agent from skills/seam alone (SPEC criterion 22). Kept as written.
import { Effect, Option, Schema } from "effect"
import { App } from "@/lib/app"
import { NewNote, Notes } from "@/lib/notes"

export const GET = App.route(Effect.gen(function*() {
  const notes = yield* Notes
  return Response.json(yield* notes.list)
}))

export const POST = App.route(Effect.fn("postNote")(function*(request) {
  const body = yield* Effect.tryPromise(() => request.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(NewNote)),
    Effect.option,
  )
  if (Option.isNone(body)) return Response.json({ error: "Expected a note" }, { status: 400 })
  const notes = yield* Notes
  return yield* notes.add(body.value.text).pipe(
    Effect.map((note) => Response.json(note, { status: 201 })),
    Effect.catchTag("DuplicateNote", (error) => Effect.succeed(Response.json(error, { status: 409 }))),
  )
}))

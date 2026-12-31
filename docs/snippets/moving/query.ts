// lib/query.ts
import { Effect } from "effect"

// Stand-ins for your database client and a service you can live without.
declare const db: { readonly users: () => Promise<ReadonlyArray<string>> }
declare const countStars: () => Promise<number>

// A failed query is a defect. Nobody has to handle it, and a page fails with
// the database's own error.
export const query = <A>(run: (client: typeof db) => Promise<A>) =>
  Effect.promise(() => run(db))

// Here a failure has an answer, so it stays typed.
export const stars = Effect.tryPromise(() => countStars()).pipe(
  Effect.orElseSucceed(() => 0),
)

// The app every case uses. It provides Jobs only.
import { Context, Effect, Layer, Schema } from "effect"
import { Seam } from "../../src/index.ts"

export class Jobs extends Context.Service<Jobs, { readonly count: Effect.Effect<number> }>()("cases/Jobs") {}
export class Mailer extends Context.Service<Mailer, { readonly send: Effect.Effect<void> }>()("cases/Mailer") {}
export class CurrentUser extends Context.Service<CurrentUser, { readonly name: string }>()("cases/CurrentUser") {}
export class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", { retryAfterMs: Schema.Number }) {}
export class Secret extends Schema.TaggedError<Secret>()("Secret", { detail: Schema.String }) {}

export const App = Seam.make(Layer.succeed(Jobs, Jobs.of({ count: Effect.succeed(1) })))

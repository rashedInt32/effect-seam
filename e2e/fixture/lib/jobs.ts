// next-effect's job pipeline, ported onto seam. The original kept three
// services (queue, pubsub, worker) and a hand-pinned runtime. Here it is one
// service, and seam owns the runtime.
import { Context, Effect, Layer, PubSub, Queue, type Scope, Stream } from "effect"
import type { Job, JobType } from "./job"
import { QueueFull } from "./services"

export class Jobs extends Context.Service<Jobs, {
  readonly submit: (type: JobType) => Effect.Effect<Job, QueueFull>
  /**
   * Subscribes now and returns the updates to read later, so nothing
   * published after this effect runs is missed. The subscription lives as
   * long as the surrounding scope.
   */
  readonly subscribe: Effect.Effect<Stream.Stream<Job>, never, Scope.Scope>
}>()("fixture/Jobs") {}

export const JobsLive = Layer.effect(
  Jobs,
  Effect.gen(function*() {
    const queue = yield* Queue.dropping<Job>(20)
    const pubsub = yield* PubSub.unbounded<Job>()
    const publish = (job: Job) => PubSub.publish(pubsub, job)

    yield* Effect.gen(function*() {
      const job = yield* Queue.take(queue)
      yield* publish({ ...job, status: "processing" })
      yield* Effect.sleep(100 + Math.floor(Math.random() * 200))
      yield* publish({ ...job, status: Math.random() > 0.2 ? "completed" : "failed" })
    }).pipe(Effect.forever, Effect.forkScoped)

    const submit = Effect.fn("Jobs.submit")(function*(type: JobType) {
      const job: Job = { id: crypto.randomUUID(), type, status: "queued", createdAt: new Date() }
      yield* publish(job)
      if (!(yield* Queue.offer(queue, job))) {
        yield* publish({ ...job, status: "failed" })
        return yield* new QueueFull({ retryAfterMs: 1000 })
      }
      return job
    })

    const subscribe = PubSub.subscribe(pubsub).pipe(Effect.map(Stream.fromSubscription))

    return Jobs.of({ submit, subscribe })
  }),
)

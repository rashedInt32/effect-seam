// lib/jobs/index.ts
import {
  Context,
  Effect,
  Layer,
  PubSub,
  Queue,
  Ref,
  type Scope,
  Stream,
} from "effect"
import { type Job, JobNotFound, type NewJob, QueueFull } from "./schema"

export class Jobs extends Context.Service<Jobs, {
  readonly recent: Effect.Effect<ReadonlyArray<Job>>
  readonly count: Effect.Effect<number>
  readonly find: (id: string) => Effect.Effect<Job, JobNotFound>
  readonly submit: (input: NewJob) => Effect.Effect<Job, QueueFull>
  readonly archive: (id: string) => Effect.Effect<void, JobNotFound>
  /** Subscribes now. The stream of updates lives as long as the scope. */
  readonly subscribe: Effect.Effect<Stream.Stream<Job>, never, Scope.Scope>
}>()("app/Jobs") {}

export const JobsLive = Layer.effect(
  Jobs,
  Effect.gen(function*() {
    const jobs = yield* Ref.make(new Map<string, Job>())
    const queue = yield* Queue.dropping<Job>(100)
    const pubsub = yield* PubSub.unbounded<Job>()

    const save = (job: Job) =>
      Ref.update(jobs, (all) => new Map(all).set(job.id, job)).pipe(
        Effect.andThen(PubSub.publish(pubsub, job)),
      )
    const forget = (id: string) =>
      Ref.update(jobs, (all) => {
        const next = new Map(all)
        next.delete(id)
        return next
      })

    // The worker lives as long as the runtime.
    // A dev reload or shutdown interrupts it.
    yield* Effect.gen(function*() {
      const job = yield* Queue.take(queue)
      yield* save({ ...job, status: "processing" })
      yield* Effect.sleep("1 second")
      yield* save({ ...job, status: "done" })
    }).pipe(Effect.forever, Effect.forkScoped)

    const find = Effect.fn("Jobs.find")(function*(id: string) {
      const job = (yield* Ref.get(jobs)).get(id)
      if (job === undefined) return yield* new JobNotFound({ id })
      return job
    })

    return Jobs.of({
      recent: Ref.get(jobs).pipe(
        Effect.map((all) => [...all.values()].slice(-20)),
      ),
      count: Ref.get(jobs).pipe(Effect.map((all) => all.size)),
      find,
      submit: Effect.fn("Jobs.submit")(function*(input: NewJob) {
        const id = crypto.randomUUID()
        const job: Job = { id, type: input.type, status: "queued" }
        yield* save(job)
        if (!(yield* Queue.offer(queue, job))) {
          yield* forget(job.id)
          return yield* new QueueFull({ retryAfterMs: 1000 })
        }
        return job
      }),
      archive: Effect.fn("Jobs.archive")(function*(id: string) {
        yield* find(id)
        yield* forget(id)
      }),
      subscribe: PubSub.subscribe(pubsub).pipe(
        Effect.map(Stream.fromSubscription),
      ),
    })
  }),
)

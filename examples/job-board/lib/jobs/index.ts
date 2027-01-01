// lib/jobs/index.ts: every rule about jobs, and the only code that reads them.
import { Form } from "effect-seam"
import { type Cause, Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient, type SqlError, SqlSchema } from "effect/sql"
import { inTime, orErrorPage } from "@/lib/database"
import { Demo, GUEST_JOBS } from "@/lib/demo"
import {
  Job,
  JobId,
  type JobInput,
  JobKind,
  JobNotFound,
  type Search,
} from "./schema"

/** Who is looking: a user's id, or nobody. */
type Viewer = string | undefined

export class Jobs extends Context.Service<Jobs, {
  /** The newest jobs this visitor may see. */
  readonly search: (
    search: Search,
    viewer: Viewer,
  ) => Effect.Effect<ReadonlyArray<Job>>
  readonly find: (
    id: string,
    viewer: Viewer,
  ) => Effect.Effect<Job, JobNotFound>
  /** Posts a job, or changes one of the owner's. Gives its id. */
  readonly save: (
    input: JobInput,
    owner: string,
  ) => Effect.Effect<
    string,
    JobNotFound | Form.Invalid<"" | "title" | "salaryMax">
  >
  readonly remove: (
    id: string,
    owner: string,
  ) => Effect.Effect<void, JobNotFound>
}>()("app/Jobs") {}

// Said on the form, which keeps everything typed.
export const CANT_SAVE = "We can't save right now. Your text is still here. Try again in a moment."
export const SIGNED_OUT = "You are signed out. Sign in in another tab, then try again here."

const Row = Schema.Struct({
  title: Schema.String,
  company: Schema.String,
  location: Schema.String,
  kind: JobKind,
  remote: Schema.Boolean,
  salary_min: Schema.NullOr(Schema.Int),
  salary_max: Schema.NullOr(Schema.Int),
  description: Schema.String,
  owner: Schema.String,
})
const Saved = Schema.Struct({ id: JobId })
const Looked = Schema.NullOr(Schema.String)

export const JobsLive = Layer.effect(
  Jobs,
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const demo = yield* Demo

    const columns = sql`id, title, company, location, kind, remote,
      salary_min as "salaryMin", salary_max as "salaryMax", description, owner`

    // In the demo, what a guest posts is theirs alone.
    const visible = (viewer: string | null) =>
      demo ? sql`(owner is null or owner = ${viewer})` : sql`true`

    const search = SqlSchema.findAll({
      Request: Schema.Struct({
        q: Schema.String,
        kind: Schema.NullOr(JobKind),
        viewer: Looked,
      }),
      Result: Job,
      execute: ({ kind, q, viewer }) =>
        sql`select ${columns} from jobs
          where ${visible(viewer)}
            and ${kind === null ? sql`true` : sql`kind = ${kind}`}
            and position(lower(${q}) in
              lower(title || ' ' || company || ' ' || location)) > 0
          order by created_at desc
          limit 50`,
    })

    const find = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: JobId, viewer: Looked }),
      Result: Job,
      execute: ({ id, viewer }) =>
        sql`select ${columns} from jobs
          where id = ${id} and ${visible(viewer)}`,
    })

    const insert = SqlSchema.findOne({
      Request: Row,
      Result: Saved,
      execute: (row) => sql`insert into jobs ${sql.insert(row)} returning id`,
    })

    // The owner is part of the question, so nobody changes another's job.
    const update = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: JobId, row: Row }),
      Result: Saved,
      execute: ({ id, row }) =>
        sql`update jobs set ${sql.update(row, ["owner"])}
          where id = ${id} and owner = ${row.owner}
          returning id`,
    })

    const remove = SqlSchema.findOneOption({
      Request: Schema.Struct({ id: JobId, owner: Schema.String }),
      Result: Saved,
      execute: ({ id, owner }) =>
        sql`delete from jobs where id = ${id} and owner = ${owner}
          returning id`,
    })

    // Holds the owner's row until the transaction ends, so many posts at once
    // are counted one after the other.
    const holdOwner = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ id: Schema.String }),
      execute: (owner) =>
        sql`select id from "user" where id = ${owner} for update`,
    })

    const countOf = SqlSchema.findOne({
      Request: Schema.String,
      Result: Schema.Struct({ count: Schema.Int }),
      execute: (owner) =>
        sql`select count(*)::int as count from jobs where owner = ${owner}`,
    })

    const orNotFound = <A>(found: Option.Option<A>) =>
      Option.match(found, {
        onNone: () => Effect.fail(new JobNotFound()),
        onSome: Effect.succeed,
      })

    const post = Effect.fn("Jobs.post")(function*(row: typeof Row.Type) {
      // A guest is forgotten after a day, also one who still has the page open.
      if (Option.isNone(yield* holdOwner(row.owner))) {
        return yield* Form.invalid({ "": SIGNED_OUT })
      }
      if (demo && (yield* countOf(row.owner)).count >= GUEST_JOBS) {
        return yield* Form.invalid({
          "": `A guest can have ${GUEST_JOBS} jobs. Delete one first.`,
        })
      }
      return yield* insert(row)
    }, sql.withTransaction)

    const sayWhy = Effect.fnUntraced(function*(
      error: SqlError.SqlError | Cause.TimeoutError,
    ) {
      // The database refuses a second job with this title and company.
      if (error._tag === "SqlError" && error.reason._tag === "UniqueViolation") {
        return yield* Form.invalid({ title: "You already posted this job" })
      }
      // Our fault, so it is logged. The form stays, with the text in it.
      yield* Effect.logError("a job could not be saved", error)
      return yield* Form.invalid({ "": CANT_SAVE })
    })

    return Jobs.of({
      search: ({ kind, q }, viewer) =>
        orErrorPage(search({
          q: q ?? "",
          kind: kind ?? null,
          viewer: viewer ?? null,
        })),

      find: Effect.fn("Jobs.find")(function*(id, viewer) {
        const found = yield* orErrorPage(find({ id, viewer: viewer ?? null }))
        return yield* orNotFound(found)
      }),

      save: Effect.fn("Jobs.save")(function*({ id, ...input }, owner) {
        const { salaryMax = null, salaryMin = null } = input
        if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) {
          return yield* Form.invalid({
            salaryMax: "Must not be less than the minimum",
          })
        }
        const row = {
          title: input.title,
          company: input.company,
          location: input.location,
          kind: input.kind,
          remote: input.remote,
          salary_min: salaryMin,
          salary_max: salaryMax,
          description: input.description,
          owner,
        }
        const saving = id === undefined
          ? Effect.asSome(post(row))
          : update({ id, row })
        const saved = yield* inTime(saving).pipe(
          Effect.catchTag(["SqlError", "TimeoutError"], sayWhy),
          Effect.catchTag(
            ["SchemaError", "NoSuchElementError"],
            (error) => Effect.die(error),
          ),
        )
        return (yield* orNotFound(saved)).id
      }),

      remove: Effect.fn("Jobs.remove")(function*(id, owner) {
        yield* orNotFound(yield* orErrorPage(remove({ id, owner })))
      }),
    })
  }),
)

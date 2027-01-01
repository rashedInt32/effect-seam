// Plain data, safe to import from client components.
import { Form } from "effect-seam/client"
import { Schema } from "effect"

export const kinds = {
  "full-time": "Full time",
  "part-time": "Part time",
  contract: "Contract",
} as const

export const JobKind = Schema.Literals(["full-time", "part-time", "contract"])
export const JobId = Schema.String.check(Schema.isUUID())

const Text = (max: number) =>
  Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max))
const Salary = Form.Optional(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000_000 })),
)

// What the form sends. Without an id it is a new job.
export const JobInput = Schema.Struct({
  id: Schema.optional(JobId),
  title: Text(80),
  company: Text(60),
  location: Text(60),
  kind: JobKind,
  remote: Form.Checkbox,
  salaryMin: Salary,
  salaryMax: Salary,
  description: Text(4000),
})
export type JobInput = typeof JobInput.Type

// What the site shows.
export const Job = Schema.Struct({
  id: JobId,
  title: Schema.String,
  company: Schema.String,
  location: Schema.String,
  kind: JobKind,
  remote: Schema.Boolean,
  salaryMin: Schema.NullOr(Schema.Int),
  salaryMax: Schema.NullOr(Schema.Int),
  description: Schema.String,
  // Nobody owns a sample job.
  owner: Schema.NullOr(Schema.String),
})
export type Job = typeof Job.Type

export const Search = Schema.Struct({
  q: Schema.optional(Schema.String.check(Schema.isMaxLength(100))),
  kind: Form.Optional(JobKind),
})
export type Search = typeof Search.Type

// No such job, or not one this visitor may see or change.
export class JobNotFound
  extends Schema.TaggedError<JobNotFound>()("JobNotFound", {})
{}

// lib/jobs/schema.ts: plain data, safe to import from client components
import { Schema } from "effect"

export const JobType = Schema.Literals(["resize-image", "send-email"])

export const Job = Schema.Struct({
  id: Schema.String,
  type: JobType,
  status: Schema.Literals(["queued", "processing", "done"]),
})
export interface Job extends Schema.Schema.Type<typeof Job> {}

export const NewJob = Schema.Struct({
  type: JobType,
  priority: Schema.Int,
  note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
})
export type NewJob = typeof NewJob.Type

export class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", {
  retryAfterMs: Schema.Number,
}) {}

export class JobNotFound extends Schema.TaggedError<JobNotFound>()(
  "JobNotFound",
  { id: Schema.String },
) {}

/** One job as the JSON text of a server-sent event. */
export const JobJson = Schema.fromJsonString(Schema.toCodecJson(Job))

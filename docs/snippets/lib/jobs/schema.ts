// lib/jobs/schema.ts: plain data, safe to import from client components
import { Schema } from "effect"

// The kinds of job the queue accepts.
export const JobType = Schema.Literals(["resize-image", "send-email"])

// A job, as the app stores it and sends it to the browser.
export const Job = Schema.Struct({
  id: Schema.String,
  type: JobType,
  status: Schema.Literals(["queued", "processing", "done"]),
})
export interface Job extends Schema.Schema.Type<typeof Job> {}

// What a form or a request sends to create a job.
export const NewJob = Schema.Struct({
  type: JobType,
  priority: Schema.Int,
  // From 1 to 80 characters.
  note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
})
export type NewJob = typeof NewJob.Type

// The queue is full. The caller can retry after retryAfterMs.
export class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", {
  retryAfterMs: Schema.Number,
}) {}

// No job has this id.
export class JobNotFound extends Schema.TaggedError<JobNotFound>()(
  "JobNotFound",
  { id: Schema.String },
) {}

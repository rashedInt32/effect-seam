// Job data, safe to import from client components. The service lives in jobs.ts.
import { Schema } from "effect"

export const JobType = Schema.Literals(["resize-image", "send-email", "generate-report"])
export type JobType = typeof JobType.Type

export const JobStatus = Schema.Literals(["queued", "processing", "completed", "failed"])
export type JobStatus = typeof JobStatus.Type

export const Job = Schema.Struct({
  id: Schema.String,
  type: JobType,
  status: JobStatus,
  createdAt: Schema.Date,
})
export interface Job extends Schema.Schema.Type<typeof Job> {}

export const NewJob = Schema.Struct({ type: JobType })

/** One job as the JSON text of a server-sent event. */
export const JobJson = Schema.fromJsonString(Schema.toCodecJson(Job))

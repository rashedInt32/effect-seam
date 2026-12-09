// app/jobs/actions.ts
"use server"

import { Effect, Result, Schema } from "effect"
import { Jobs } from "@/lib/jobs"
import { NewJob } from "@/lib/jobs/schema"
import { runtime } from "@/lib/runtime"

// Form fields are strings, so the form needs its own schema.
const NewJobForm = Schema.Struct({
  ...NewJob.fields,
  priority: Schema.NumberFromString.check(Schema.isInt()),
})

export type SubmitState =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Submitted"; readonly id: string }
  | { readonly _tag: "Invalid"; readonly message: string }
  | { readonly _tag: "QueueFull"; readonly retryAfterMs: number }

export async function submitJob(
  _previous: SubmitState,
  formData: FormData,
): Promise<SubmitState> {
  const input = Schema.decodeUnknownResult(NewJobForm)(Object.fromEntries(formData))
  if (Result.isFailure(input)) {
    return { _tag: "Invalid", message: input.failure.message }
  }
  const result = await runtime.runPromise(
    Effect.gen(function*() {
      const jobs = yield* Jobs
      return yield* jobs.submit(input.success)
    }).pipe(Effect.result),
  )
  if (Result.isFailure(result)) {
    return { _tag: "QueueFull", retryAfterMs: result.failure.retryAfterMs }
  }
  return { _tag: "Submitted", id: result.success.id }
}

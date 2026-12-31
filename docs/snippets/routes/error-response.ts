// lib/app.ts
import { Seam } from "effect-seam"
import { Predicate } from "effect"
import { JobsLive } from "@/lib/jobs"

// Every failed route answers { "error": "..." }, as this API always has.
const errorResponse: Seam.ErrorResponse = ({ error, reason, status }) => {
  if (Predicate.isTagged(error, "JobNotFound")) {
    return Response.json({ error: "No such job" }, { status: 404 })
  }
  // A guard's 401, bad input, and whatever nobody expected.
  return Response.json({ error: reason }, { status })
}

export const App = Seam.make(JobsLive, { errorResponse })

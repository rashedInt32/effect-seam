// lib/db.ts: plain async functions, for the Next.js-only version
export interface Job {
  readonly id: string
  readonly type: "resize-image" | "send-email"
  readonly status: "queued" | "processing" | "done"
}

export interface User {
  readonly id: string
  readonly name: string
}

export class QueueFullError extends Error {}

// Stand-ins for your database.
const jobs = new Map<string, Job>()
const sessions = new Map<string, User>()

export async function userForToken(token: string | undefined) {
  return token === undefined ? undefined : sessions.get(token)
}

export async function findJob(id: string) {
  return jobs.get(id)
}

export async function enqueue(input: {
  readonly type: Job["type"]
  readonly priority: number
  readonly note: string
}): Promise<Job> {
  if (jobs.size >= 100) throw new QueueFullError()
  const job: Job = { id: crypto.randomUUID(), type: input.type, status: "queued" }
  jobs.set(job.id, job)
  return job
}

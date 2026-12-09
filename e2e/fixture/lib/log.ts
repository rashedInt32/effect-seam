import { appendFileSync } from "node:fs"

/** JSON-lines event log the e2e harness reads. No-op outside the harness. */
export const log = (event: Record<string, unknown>): void => {
  const file = process.env.SEAM_E2E_LOG
  if (!file) return
  appendFileSync(file, JSON.stringify({ t: Date.now(), pid: process.pid, ...event }) + "\n")
}

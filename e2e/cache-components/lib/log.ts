import { appendFileSync } from "node:fs"

/**
 * JSON-lines event log the e2e harness reads. No-op outside the harness.
 * It never reads Date.now(), which a Cache Components prerender refuses.
 */
export const log = (event: Record<string, unknown>): void => {
  const file = process.env.SEAM_E2E_LOG
  if (!file) return
  const t = Math.floor(performance.timeOrigin + performance.now())
  appendFileSync(file, JSON.stringify({ t, pid: process.pid, ...event }) + "\n")
}

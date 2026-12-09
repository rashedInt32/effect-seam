// lib/runtime.ts: the hand-wired runtime
import { Layer, ManagedRuntime } from "effect"
import { JobsLive } from "./jobs"
import { SessionsLive } from "./token-sessions"

const AppLayer = Layer.mergeAll(JobsLive, SessionsLive)

// Pinned on globalThis, so a dev reload doesn't build a second runtime.
// The cost: after you edit a service, requests keep running the old one
// until you restart the dev server.
const pinned = globalThis as unknown as {
  __runtime?: ManagedRuntime.ManagedRuntime<Layer.Success<typeof AppLayer>, never>
}

export const runtime = (pinned.__runtime ??= ManagedRuntime.make(AppLayer))

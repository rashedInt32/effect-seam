// lib/app.ts
import { Seam } from "effect-seam"
import { Layer } from "effect"
import { JobsLive } from "./jobs"
import { SessionsLive } from "./sessions"

// One app for the project, built from every service your handlers use.
export const App = Seam.make(Layer.mergeAll(JobsLive, SessionsLive))

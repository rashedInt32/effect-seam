import { Seam } from "@rashed.parvez/seam"
import { Layer } from "effect"
import { JobsLive } from "./jobs"
import { ProbeLive } from "./services"

export const App = Seam.make(Layer.mergeAll(ProbeLive, JobsLive))

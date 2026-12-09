import { Seam } from "@rashed.parvez/seam"
import { Layer } from "effect"
import { JobsLive } from "./jobs"
import { NotesLive } from "./notes"
import { ProbeLive } from "./services"

export const App = Seam.make(Layer.mergeAll(ProbeLive, JobsLive, NotesLive))
